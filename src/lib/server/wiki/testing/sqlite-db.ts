import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const SCHEMA = fileURLToPath(new URL('./schema.sql', import.meta.url))

/** Executes the production SQL, with immediate foreign keys and transactional database batches. */
export function sqliteDb() {
	const sql = new DatabaseSync(':memory:')
	sql.exec('PRAGMA foreign_keys = ON')
	const state: { beforeBatch?: () => void | Promise<void>; afterBatch?: () => void | Promise<void> } = {}
	const db = {
		prepare(query: string) {
			let params: unknown[] = []
			const statement = {
				bind(...values: unknown[]) { params = values; return statement },
				async first(column?: string) {
					const row = sql.prepare(query).get(...params as never[]) ?? null
					return column && row ? row[column] : row
				},
				async all() { return { results: sql.prepare(query).all(...params as never[]), success: true, meta: {} } },
				async run() { return statement.execute() },
				execute() {
					const meta = sql.prepare(query).run(...params as never[])
					return { results: [], success: true, meta: { changes: Number(meta.changes) } }
				}
			}
			return statement
		},
		async batch(statements: { execute(): unknown }[]) {
			const before = state.beforeBatch
			state.beforeBatch = undefined
			if (before) await before()
			sql.exec('BEGIN')
			let results: unknown[]
			try { results = statements.map((s) => s.execute()); sql.exec('COMMIT') }
			catch (cause) { sql.exec('ROLLBACK'); throw cause }
			const after = state.afterBatch
			state.afterBatch = undefined
			if (after) await after()
			return results
		}
	}
	sql.exec(readFileSync(SCHEMA, 'utf8'))
	return { db: db as unknown as WikiDatabase, sql, state, close: () => sql.close() }
}

export function seedSection(sql: DatabaseSync) {
	sql.exec(`INSERT INTO users (id, auth_subject, username, email, role) VALUES ('u-admin', 'admin', 'Admin', 'admin@qq.com', 'admin'),
		('u-member', 'member', 'Member', 'member@qq.com', 'member'), ('u-mod', 'moderator', 'Moderator', 'moderator@qq.com', 'moderator');
		INSERT INTO wiki_pages (id, entity_type, entity_id, slug) VALUES ('page', 'card', 'Bash', 'card:Bash');
		INSERT INTO wiki_sections (id, page_id, section_key) VALUES ('s1', 'page', 'overview');
		INSERT INTO wiki_section_translations (id, section_id, locale, title, content, status, version)
			VALUES ('t-eng', 's1', 'eng', 'Overview', 'baseline', 'published', 1),
				('t-zhs', 's1', 'zhs', '概述', '基线', 'published', 1);
		INSERT INTO wiki_revisions (id, translation_id, revision_no, title, content) VALUES
			('r-eng', 't-eng', 1, 'Overview', 'baseline'), ('r-zhs', 't-zhs', 1, '概述', '基线');
		UPDATE wiki_section_translations SET current_revision_id = 'r-eng' WHERE id = 't-eng';
		UPDATE wiki_section_translations SET current_revision_id = 'r-zhs' WHERE id = 't-zhs';`)
}
