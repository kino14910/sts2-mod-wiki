import crypto from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { scanWikiContent } from './scan.mjs'
import { seedWikiContent } from './seed.mjs'
import { requireDatabaseUrl } from './env.mjs'
import { classifySourceState, actionForSyncCase } from '../../src/lib/server/wiki/source-sync-service.ts'

const projectRoot = path.resolve(fileURLToPath(new URL('../..', import.meta.url)))
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')"

async function findTranslation(db, file) {
	const page = file.entityType
		? await db.prepare(`SELECT id FROM wiki_pages WHERE page_type = 'entity' AND entity_type = ?
			AND lower(entity_id) IN (lower(?), lower(?)) AND identity_status = 'active'
			ORDER BY CASE WHEN entity_id = ? THEN 0 WHEN entity_id = ? THEN 1 ELSE 2 END LIMIT 1`)
			.bind(file.entityType, file.entityId, `sts2:${file.entityId}`, `sts2:${file.entityId}`, file.entityId).first()
		: await db.prepare(`SELECT id FROM wiki_pages WHERE page_type = 'mod' AND mod_id = ? AND slug = ? AND identity_status = 'active' LIMIT 1`)
			.bind(file.modId, file.pageSlug).first()
	if (!page) return null
	const section = await db.prepare('SELECT id FROM wiki_sections WHERE page_id = ? AND section_key = ? LIMIT 1')
		.bind(page.id, file.sectionKey).first()
	if (!section) return null
	return db.prepare('SELECT id, title, content, version, current_revision_id FROM wiki_section_translations WHERE section_id = ? AND locale = ? LIMIT 1')
		.bind(section.id, file.locale).first()
}

/**
 * Source sync for one language version at a time. Only case A (upstream changed, community did
 * not) publishes automatically; case C becomes a conflict proposal for human review.
 */
export async function syncWikiContent(db, scan, options = {}) {
	if (scan.errors.length) throw new Error(`Scan validation failed: ${scan.errors.join('; ')}`)
	const plan = []
	const missing = []
	for (const file of scan.files) {
		const translation = await findTranslation(db, file)
		if (!translation) { missing.push(file); continue }
		const source = await db.prepare('SELECT id, source_path, source_hash, source_content, source_status FROM wiki_section_sources WHERE translation_id = ? LIMIT 1')
			.bind(translation.id).first()
		const syncCase = classifySourceState(
			{
				exists: !!source,
				baseContent: source?.source_content ?? '',
				baseHash: source?.source_hash ?? '',
				currentContent: translation.content,
				sourceStatus: source?.source_status ?? 'active'
			},
			{ content: file.content, hash: file.contentHash }
		)
		if (syncCase === 'NEW') { missing.push(file); continue }
		if (options.dryRun) {
			plan.push({ source: file.sourcePath, case: syncCase, reason: actionForSyncCase(syncCase).reason })
			continue
		}
		const sourceId = source.id
		const revisionId = `sync:revision:${crypto.randomUUID()}`
		const guard = `EXISTS (SELECT 1 FROM wiki_section_translations t JOIN wiki_section_sources src ON src.translation_id = t.id
			WHERE t.id = ? AND t.version = ? AND src.id = ? AND src.source_hash = ?)`
		const guardParams = [translation.id, translation.version, sourceId, source.source_hash]
		const snapshot = [
			`UPDATE wiki_section_sources SET source_path = ?, source_hash = ?, source_content = ?, source_status = 'active',
			 last_synced_at = ${NOW}, updated_at = ${NOW} WHERE id = ? AND ${guard}`,
			[file.sourcePath, file.contentHash, file.content, sourceId, ...guardParams]
		]
		if (syncCase === 'A') {
			await db.batch([
				db.prepare(`INSERT INTO wiki_revisions (id, translation_id, revision_no, parent_revision_id, title, content, summary, source_type, source_reference, created_at)
					SELECT ?, ?, (SELECT COALESCE(MAX(revision_no), 0) + 1 FROM wiki_revisions WHERE translation_id = ?), ?, ?, ?, 'Upstream content update', 'mod_update', ?, ${NOW}
					WHERE ${guard}`)
					.bind(revisionId, translation.id, translation.id, translation.current_revision_id, translation.title, file.content, file.sourcePath, ...guardParams),
				db.prepare(`UPDATE wiki_section_translations SET current_revision_id = ?, content = ?, version = version + 1, updated_at = ${NOW}
					WHERE id = ? AND version = ? AND EXISTS (SELECT 1 FROM wiki_revisions WHERE id = ?)`)
					.bind(revisionId, file.content, translation.id, translation.version, revisionId),
				db.prepare(`UPDATE wiki_section_sources SET source_path = ?, source_hash = ?, source_content = ?, source_status = 'active',
					last_synced_at = ${NOW}, updated_at = ${NOW} WHERE id = ? AND EXISTS (SELECT 1 FROM wiki_revisions WHERE id = ?)`)
					.bind(file.sourcePath, file.contentHash, file.content, sourceId, revisionId),
				db.prepare(`UPDATE wiki_source_updates SET status = 'withdrawn', review_note = 'Superseded by automatic upstream publication',
					reviewed_at = ${NOW} WHERE source_id = ? AND status IN ('pending', 'conflict') AND EXISTS (SELECT 1 FROM wiki_revisions WHERE id = ?)`)
					.bind(sourceId, revisionId),
				db.prepare(`INSERT INTO wiki_audit_logs (id, actor_id, action, target_type, target_id, metadata_json)
					SELECT ?, NULL, 'wiki.sync.publish', 'wiki_translation', ?, ? WHERE EXISTS (SELECT 1 FROM wiki_revisions WHERE id = ?)`)
					.bind(crypto.randomUUID(), translation.id, JSON.stringify({ sourcePath: file.sourcePath, hash: file.contentHash }), revisionId)
			])
		} else if (syncCase === 'C') {
			const updateId = `sync:update:${crypto.randomUUID()}`
			await db.batch([
				db.prepare(`UPDATE wiki_source_updates SET status = 'withdrawn', review_note = 'Superseded by newer upstream content',
					reviewed_at = ${NOW} WHERE source_id = ? AND incoming_hash != ? AND status IN ('pending', 'conflict') AND ${guard}`)
					.bind(sourceId, file.contentHash, ...guardParams),
				db.prepare(`INSERT OR IGNORE INTO wiki_source_updates
					(id, source_id, translation_id, base_content, current_content, incoming_content, base_hash, incoming_hash, incoming_mod_version, status)
					SELECT ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'conflict' WHERE ${guard}
					AND NOT EXISTS (SELECT 1 FROM wiki_source_updates WHERE source_id = ? AND base_hash = ? AND incoming_hash = ? AND status = 'rejected')`)
					.bind(updateId, sourceId, translation.id, source.source_content, translation.content, file.content,
						source.source_hash, file.contentHash, ...guardParams, sourceId, source.source_hash, file.contentHash),
				db.prepare(`UPDATE wiki_section_sources SET source_path = ?, source_status = 'active' WHERE id = ? AND ${guard}`)
					.bind(file.sourcePath, sourceId, ...guardParams),
				db.prepare(`INSERT INTO wiki_audit_logs (id, actor_id, action, target_type, target_id, metadata_json)
					SELECT ?, NULL, 'wiki.sync.conflict', 'wiki_translation', ?, ? WHERE EXISTS (SELECT 1 FROM wiki_source_updates WHERE id = ?)`)
					.bind(crypto.randomUUID(), translation.id, JSON.stringify({ incomingHash: file.contentHash }), updateId)
			])
		} else {
			await db.batch([
				db.prepare(snapshot[0]).bind(...snapshot[1]),
				db.prepare(`UPDATE wiki_source_updates SET status = 'withdrawn', review_note = 'Upstream matches the published content or baseline',
					reviewed_at = ${NOW} WHERE source_id = ? AND status IN ('pending', 'conflict')
					AND EXISTS (SELECT 1 FROM wiki_section_sources WHERE id = ? AND source_hash = ?)`)
					.bind(sourceId, sourceId, file.contentHash)
			])
		}
		plan.push({ source: file.sourcePath, case: syncCase, reason: actionForSyncCase(syncCase).reason })
	}

	if (missing.length) {
		const seeded = await seedWikiContent(db, { files: missing, errors: [] })
		plan.push(...seeded.plan)
	}

	const known = new Set(scan.files.map((file) => file.sourcePath))
	const orphanSources = (await db.prepare(
		`SELECT id, translation_id, source_path FROM wiki_section_sources WHERE source_status = 'active' AND source_path LIKE 'content/wiki/%'`
	).all()).results
	for (const source of orphanSources) {
		if (known.has(source.source_path)) continue
		if (options.dryRun) {
			plan.push({ source: source.source_path, case: 'E', reason: actionForSyncCase('E').reason })
			continue
		}
		await db.batch([
			db.prepare(`UPDATE wiki_section_sources SET source_status = 'deleted', updated_at = ${NOW} WHERE id = ?`).bind(source.id),
			db.prepare(`UPDATE wiki_source_updates SET status = 'withdrawn', review_note = 'Upstream file was removed', reviewed_at = ${NOW}
				WHERE source_id = ? AND status IN ('pending', 'conflict')`).bind(source.id),
			db.prepare(`INSERT INTO wiki_audit_logs (id, actor_id, action, target_type, target_id, metadata_json)
				VALUES (?, NULL, 'wiki.sync.source_deleted', 'wiki_translation', ?, ?)`)
				.bind(crypto.randomUUID(), source.translation_id, JSON.stringify({ sourcePath: source.source_path }))
		])
		plan.push({ source: source.source_path, case: 'E', reason: actionForSyncCase('E').reason })
	}
	return { plan }
}

async function main() {
	const args = process.argv.slice(2)
	const scan = scanWikiContent(projectRoot)
	if (scan.errors.length) throw new Error(scan.errors.join('\n'))
	const connectionString = requireDatabaseUrl()
	const { Pool } = await import('pg')
	const { createPostgresDatabase } = await import('../../src/lib/server/db/postgres.ts')
	const pool = new Pool({ connectionString })
	try {
		const result = await syncWikiContent(createPostgresDatabase(pool), scan, { dryRun: args.includes('--dry-run') })
		for (const row of result.plan) console.log(`${row.case.padEnd(5)} ${row.source}: ${row.reason}`)
	} finally {
		await pool.end()
	}
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
	main().catch((error) => { console.error(`[wiki] ${error.message}`); process.exitCode = 1 })
