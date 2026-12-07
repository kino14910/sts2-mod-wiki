import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { requireDatabaseUrl } from './env.mjs'

const projectRoot = path.resolve(fileURLToPath(new URL('../..', import.meta.url)))
const KIND = { card: 'cards', relic: 'relics', potion: 'potions', power: 'powers', keyword: 'keywords', character: 'characters' }

/** Reuses an existing directory whose name differs only in case, so export never forks the tree. */
function entityDir(root, kind, name) {
	const base = path.join(root, 'content/wiki', kind)
	if (fs.existsSync(base)) {
		const match = fs
			.readdirSync(base, { withFileTypes: true })
			.find((entry) => entry.isDirectory() && entry.name.toLowerCase() === name.toLowerCase())
		if (match) return path.join(base, match.name)
	}
	return path.join(base, name)
}

/** PostgreSQL is authoritative; this writes a reviewable mirror that can be re-seeded safely. */
export async function exportWikiContent(db, root = projectRoot) {
	const rows = (await db.prepare(
		`SELECT p.page_type, p.mod_id, p.entity_type, p.entity_id, p.slug,
			s.section_key, s.content_type, s.sort_order, s.heading_level,
			t.locale, t.title, t.content
		FROM wiki_section_translations t
		JOIN wiki_sections s ON s.id = t.section_id
		JOIN wiki_pages p ON p.id = s.page_id
		WHERE p.identity_status = 'active' AND t.status = 'published'
		ORDER BY p.id, s.sort_order, s.section_key, t.locale`
	).all()).results

	const written = []
	const meta = new Map()
	for (const row of rows) {
		const dir = row.page_type === 'mod'
			? path.join(root, 'content/wiki/mods', row.mod_id, row.slug, row.locale)
			: path.join(entityDir(root, KIND[row.entity_type] ?? 'cards', row.entity_id.replace(/^[^:]+:/, '')), row.locale)
		const extension = row.content_type === 'markdown' ? 'md' : 'json'
		fs.mkdirSync(dir, { recursive: true })
		const file = path.join(dir, `${row.section_key}.${extension}`)
		fs.writeFileSync(file, row.content, 'utf8')
		written.push(path.relative(root, file).split(path.sep).join('/'))
		const key = `${dir}\u0000${row.section_key}`
		meta.set(key, {
			dir,
			sectionKey: row.section_key,
			value: {
				title: row.title,
				sortOrder: row.sort_order,
				headingLevel: row.heading_level,
				contentType: row.content_type
			}
		})
	}
	for (const entry of meta.values()) {
		const file = path.join(entry.dir, 'sections.json')
		const current = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {}
		fs.writeFileSync(file, `${JSON.stringify({ ...current, [entry.sectionKey]: entry.value }, null, 2)}\n`, 'utf8')
	}
	return { written }
}

async function main() {
	const connectionString = requireDatabaseUrl()
	const { Pool } = await import('pg')
	const { createPostgresDatabase } = await import('../../src/lib/server/db/postgres.ts')
	const pool = new Pool({ connectionString })
	try {
		const result = await exportWikiContent(createPostgresDatabase(pool))
		for (const file of result.written) console.log(`WROTE ${file}`)
	} finally {
		await pool.end()
	}
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
	main().catch((error) => { console.error(`[wiki] ${error.message}`); process.exitCode = 1 })
