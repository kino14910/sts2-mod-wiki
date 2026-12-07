import crypto from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { scanWikiContent } from './scan.mjs'
import { requireDatabaseUrl } from './env.mjs'

const projectRoot = path.resolve(fileURLToPath(new URL('../..', import.meta.url)))

async function resolvePage(db, file) {
	if (file.entityType) {
		const scoped = `sts2:${file.entityId}`
		// Directory names may differ in case from the catalog id; matching case-insensitively keeps
		// one page per entity instead of creating a duplicate page next to the canonical one.
		const existing = await db
			.prepare(`SELECT id FROM wiki_pages WHERE page_type = 'entity' AND entity_type = ?
				AND lower(entity_id) IN (lower(?), lower(?)) AND identity_status = 'active'
				ORDER BY CASE WHEN entity_id = ? THEN 0 WHEN entity_id = ? THEN 1 ELSE 2 END LIMIT 1`)
			.bind(file.entityType, file.entityId, scoped, scoped, file.entityId)
			.first()
		if (existing) return existing.id
		const id = `seed:page:${file.entityType}:${scoped}:${crypto.randomUUID()}`
		await db
			.prepare(`INSERT INTO wiki_pages (id, mod_id, entity_type, entity_id, slug, page_type)
				VALUES (?, 'sts2', ?, ?, ?, 'entity')`)
			.bind(id, file.entityType, scoped, `${file.entityType}:${scoped}`)
			.run()
		return id
	}
	const existing = await db
		.prepare(`SELECT id FROM wiki_pages WHERE page_type = 'mod' AND mod_id = ? AND slug = ? AND identity_status = 'active' LIMIT 1`)
		.bind(file.modId, file.pageSlug)
		.first()
	if (existing) return existing.id
	const id = `seed:page:mod:${file.modId}:${file.pageSlug}:${crypto.randomUUID()}`
	await db
		.prepare(`INSERT INTO wiki_pages (id, mod_id, slug, page_type) VALUES (?, ?, ?, 'mod')`)
		.bind(id, file.modId, file.pageSlug)
		.run()
	return id
}

/**
 * Idempotent seed. Only missing translations are created; an existing translation is never
 * overwritten, so community edits and published history survive repeated runs.
 */
export async function seedWikiContent(db, scan) {
	if (scan.errors.length) throw new Error(`Scan validation failed: ${scan.errors.join('; ')}`)
	const plan = []
	for (const file of scan.files) {
		const pageId = await resolvePage(db, file)
		const section = await db
			.prepare('SELECT id FROM wiki_sections WHERE page_id = ? AND section_key = ? LIMIT 1')
			.bind(pageId, file.sectionKey)
			.first()
		const sectionId = section?.id ?? `seed:section:${pageId}:${file.sectionKey}:${crypto.randomUUID()}`
		if (!section) {
			await db
				.prepare(`INSERT OR IGNORE INTO wiki_sections (id, page_id, section_key, content_type, sort_order, heading_level)
					VALUES (?, ?, ?, ?, ?, ?)`)
				.bind(sectionId, pageId, file.sectionKey, file.contentType, file.sortOrder, file.headingLevel)
				.run()
		}
		const existing = await db
			.prepare('SELECT id, title FROM wiki_section_translations WHERE section_id = ? AND locale = ? LIMIT 1')
			.bind(sectionId, file.locale)
			.first()
		if (existing) {
			// A legacy translation can exist without a title; filling it never overwrites authored text.
			if (!existing.title && file.title) {
				await db.prepare('UPDATE wiki_section_translations SET title = ? WHERE id = ? AND title = ?')
					.bind(file.title, existing.id, '').run()
				plan.push({ source: file.sourcePath, case: 'TITLE', reason: 'Empty translation title filled from content/wiki' })
			} else {
				plan.push({ source: file.sourcePath, case: 'SKIP', reason: 'Translation already exists' })
			}
			continue
		}
		const translationId = `seed:translation:${sectionId}:${file.locale}:${crypto.randomUUID()}`
		const revisionId = `seed:revision:${translationId}`
		const sourceId = `seed:source:${translationId}`
		const results = await db.batch([
			db.prepare(`INSERT INTO wiki_section_translations (id, section_id, locale, title, content, status, version)
				SELECT ?, ?, ?, ?, ?, 'published', 1 FROM wiki_sections WHERE id = ?
				AND NOT EXISTS (SELECT 1 FROM wiki_section_translations WHERE section_id = ? AND locale = ?)`)
				.bind(translationId, sectionId, file.locale, file.title, file.content, sectionId, sectionId, file.locale),
			db.prepare(`INSERT INTO wiki_revisions (id, translation_id, revision_no, parent_revision_id, title, content, summary, source_type, source_reference)
				SELECT ?, ?, 1, NULL, ?, ?, 'Initial import from content/wiki', 'mod_seed', ?
				WHERE EXISTS (SELECT 1 FROM wiki_section_translations WHERE id = ?)`)
				.bind(revisionId, translationId, file.title, file.content, file.sourcePath, translationId),
			db.prepare(`UPDATE wiki_section_translations SET current_revision_id = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
				WHERE id = ? AND current_revision_id IS NULL AND EXISTS (SELECT 1 FROM wiki_revisions WHERE id = ?)`)
				.bind(revisionId, translationId, revisionId),
			db.prepare(`INSERT INTO wiki_section_sources (id, translation_id, source_path, source_hash, source_content, source_mod_version)
				SELECT ?, ?, ?, ?, ?, NULL WHERE EXISTS (SELECT 1 FROM wiki_revisions WHERE id = ?)`)
				.bind(sourceId, translationId, file.sourcePath, file.contentHash, file.content, revisionId),
			db.prepare(`INSERT INTO wiki_audit_logs (id, actor_id, action, target_type, target_id, metadata_json)
				SELECT ?, NULL, 'wiki.seed.import', 'wiki_translation', ?, ? WHERE EXISTS (SELECT 1 FROM wiki_revisions WHERE id = ?)`)
				.bind(crypto.randomUUID(), translationId, JSON.stringify({ sourcePath: file.sourcePath, hash: file.contentHash }), revisionId)
		])
		const created = Number(results[1].meta?.changes ?? 0) === 1
		plan.push({
			source: file.sourcePath,
			case: created ? 'NEW' : 'SKIP',
			reason: created ? 'Translation created from content/wiki' : 'Concurrent seed already created this translation'
		})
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
		const result = await seedWikiContent(createPostgresDatabase(pool), scan)
		for (const row of result.plan) console.log(`${row.case.padEnd(5)} ${row.source}: ${row.reason}`)
		if (args.includes('--dry-run')) console.log('[wiki] dry-run flag ignored: seed only writes missing translations')
	} finally {
		await pool.end()
	}
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
	main().catch((error) => { console.error(`[wiki] ${error.message}`); process.exitCode = 1 })
