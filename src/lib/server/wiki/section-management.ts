import { requirePermission, WikiCollaborationError, type MaybeActor } from './access'
import { isValidSectionKey } from './validation'

/** Sections are language neutral; each locale version is created on demand as a translation. */
export async function addWikiSection(db: WikiDatabase, actorInput: MaybeActor, input: {
	pageId: string; key: unknown; sortOrder?: unknown
}) {
	const actor = requirePermission(actorInput, 'wiki:section:manage')
	if (typeof input.key !== 'string' || !isValidSectionKey(input.key))
		throw new WikiCollaborationError(400, 'Invalid section key', 'BAD_SECTION')
	if (input.sortOrder !== undefined && (typeof input.sortOrder !== 'number' || !Number.isSafeInteger(input.sortOrder)))
		throw new WikiCollaborationError(400, 'Invalid section order', 'BAD_INPUT')
	const page = await db.prepare(`SELECT id FROM wiki_pages WHERE id = ?
		AND NOT EXISTS (SELECT 1 FROM wiki_identity_archives a WHERE a.page_id = wiki_pages.id)`).bind(input.pageId).first()
	if (!page) throw new WikiCollaborationError(404, 'Page not found', 'NOT_FOUND')
	const sectionId = crypto.randomUUID()
	const sortOrder = input.sortOrder ?? 0
	const results = await db.batch([
		db.prepare(`INSERT OR IGNORE INTO wiki_sections (id, page_id, section_key, content_type, sort_order)
			VALUES (?, ?, ?, 'markdown', ?)`).bind(sectionId, input.pageId, input.key, sortOrder),
		db.prepare(`INSERT INTO wiki_audit_logs (id, actor_id, action, target_type, target_id, metadata_json)
			SELECT ?, ?, 'wiki.section.create', 'wiki_section', id, ? FROM wiki_sections WHERE id = ?`)
			.bind(crypto.randomUUID(), actor.userId, JSON.stringify({ pageId: input.pageId, key: input.key }), sectionId)
	])
	if (!Number(results[0].meta?.changes ?? 0))
		throw new WikiCollaborationError(409, 'Section already exists', 'SECTION_EXISTS')
	return { sectionId, key: input.key, contentType: 'markdown' as const, sortOrder }
}
