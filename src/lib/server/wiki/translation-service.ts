import { normalizeWikiLocale, type WikiLocale } from '#lib/wiki-locale'
import { requirePermission, WikiCollaborationError, type MaybeActor } from './access'
import { normalizeTitle } from './edit-service'

export interface CreateTranslationInput {
	sectionId: unknown
	locale: unknown
	title?: unknown
	actor: MaybeActor
}

export interface CreatedTranslation {
	translationId: string
	sectionId: string
	locale: WikiLocale
	title: string
	version: number
}

/**
 * Creates the missing language version of an existing section. A new translation starts as an
 * empty draft at version 0, so the regular edit path (proposal or direct publish) owns the first
 * revision and its history.
 */
export async function createTranslation(
	db: WikiDatabase,
	input: CreateTranslationInput
): Promise<CreatedTranslation> {
	const actor = requirePermission(input.actor, 'wiki:proposal:create')
	if (typeof input.sectionId !== 'string' || input.sectionId.length === 0 || input.sectionId.length > 191)
		throw new WikiCollaborationError(400, 'Invalid section id', 'BAD_SECTION')
	const locale = normalizeWikiLocale(input.locale)
	if (!locale) throw new WikiCollaborationError(400, 'Unsupported locale', 'BAD_LOCALE')

	const section = await db
		.prepare(
			`SELECT s.id AS id, s.page_id AS pageId FROM wiki_sections s WHERE s.id = ?
			AND NOT EXISTS (SELECT 1 FROM wiki_identity_archives a WHERE a.page_id = s.page_id) LIMIT 1`
		)
		.bind(input.sectionId)
		.first<{ id: string; pageId: string }>()
	if (!section) throw new WikiCollaborationError(404, 'Section not found', 'SECTION_NOT_FOUND')

	const existing = await db
		.prepare('SELECT id FROM wiki_section_translations WHERE section_id = ? AND locale = ? LIMIT 1')
		.bind(section.id, locale)
		.first<{ id: string }>()
	if (existing) throw new WikiCollaborationError(409, 'Translation already exists', 'TRANSLATION_EXISTS')

	const title = normalizeTitle(input.title, '')
	const translationId = crypto.randomUUID()
	const results = await db.batch([
		db.prepare(
			`INSERT INTO wiki_section_translations (id, section_id, locale, title, content, status)
			SELECT ?, ?, ?, ?, '', 'draft' FROM wiki_sections s WHERE s.id = ?
			AND NOT EXISTS (SELECT 1 FROM wiki_section_translations t WHERE t.section_id = s.id AND t.locale = ?)`
		).bind(translationId, section.id, locale, title, section.id, locale),
		db.prepare(
			`INSERT INTO wiki_audit_logs (id, actor_id, action, target_type, target_id, metadata_json)
			SELECT ?, ?, 'wiki.translation.create', 'wiki_translation', ?, ?
			WHERE EXISTS (SELECT 1 FROM wiki_section_translations WHERE id = ?)`
		).bind(
			crypto.randomUUID(),
			actor.userId,
			translationId,
			JSON.stringify({ sectionId: section.id, locale }),
			translationId
		)
	])
	if (Number(results[0].meta?.changes ?? 0) !== 1)
		throw new WikiCollaborationError(409, 'Translation already exists', 'TRANSLATION_EXISTS')
	return { translationId, sectionId: section.id, locale, title, version: 0 }
}
