import type { CommentTargetType } from '#lib/comments'
import { resolvePublicEntityRef, type EntityRef, type PageType, type RevisionSourceType } from '#lib/entities'
import type { WikiLocale } from '#lib/wiki-locale'
import { CommentError, COMMENT_RATE_LIMIT_PER_IP, COMMENT_RATE_LIMIT_PER_TOKEN } from './comment-service'
import type {
	CommentInsert,
	CommentRow,
	CommentStore,
	ContentType,
	SourceStatus,
	SourceUpdateStatus,
	TranslationStatus,
	WikiPageRow,
	WikiRevisionRow,
	WikiSectionRow,
	WikiSectionSourceRow,
	WikiSourceUpdateRow,
	WikiTranslationRow
} from './types'

const PAGE_COLUMNS = 'id, mod_id, entity_type, entity_id, slug, page_type, created_at'
const SECTION_COLUMNS = 'id, page_id, section_key, content_type, sort_order, heading_level, created_at, updated_at'
const TRANSLATION_COLUMNS =
	'id, section_id, locale, title, content, status, current_revision_id, version, created_at, updated_at'
const REVISION_COLUMNS =
	'id, translation_id, revision_no, parent_revision_id, title, content, summary, editor_id, source_type, source_reference, created_at'
const SOURCE_COLUMNS =
	'id, translation_id, source_type, source_path, source_hash, source_content, source_mod_version, source_status, last_synced_at, created_at, updated_at'
const UPDATE_COLUMNS =
	'id, source_id, translation_id, base_content, current_content, incoming_content, base_hash, incoming_hash, incoming_mod_version, status, reviewed_by, review_note, created_at, reviewed_at, published_revision_id'
const COMMENT_COLUMNS =
	'id, target_type, target_id, parent_id, author_name, author_user_id, author_avatar_url, author_token_hash, author_ip_hash, content, status, created_at, updated_at'

export interface PageInsert {
	id: string
	modId: string | null
	entityType: string | null
	entityId: string | null
	slug: string
	pageType: PageType
}

export interface RevisionInsert {
	id: string
	translationId: string
	revisionNo: number
	parentRevisionId: string | null
	title: string
	content: string
	summary: string
	editorId: string | null
	sourceType: RevisionSourceType
	sourceReference?: string | null
}

export interface TranslationInsert {
	id: string
	sectionId: string
	locale: WikiLocale
	title: string
	content: string
	status: TranslationStatus
}

export interface SourceInsert {
	id: string
	translationId: string
	sourcePath: string
	sourceHash: string
	sourceContent: string
	modVersion: string | null
}

export interface SourceUpdateInsert {
	id: string
	sourceId: string
	translationId: string
	baseContent: string
	currentContent: string
	incomingContent: string
	baseHash: string
	incomingHash: string
	status: SourceUpdateStatus
}

export async function findPageByEntity(
	db: WikiDatabase,
	ref: EntityRef
): Promise<WikiPageRow | null> {
	const resolved = resolvePublicEntityRef(ref)
	const scopedId = resolved ? `${resolved.modId}:${resolved.id}` : ref.id
	return db
		.prepare(
			`SELECT ${PAGE_COLUMNS} FROM wiki_pages WHERE page_type = 'entity' AND entity_type = ? AND entity_id IN (?, ?)
			AND NOT EXISTS (SELECT 1 FROM wiki_identity_archives a WHERE a.page_id = wiki_pages.id)
			ORDER BY CASE WHEN entity_id = ? THEN 0 ELSE 1 END LIMIT 1`
		)
		.bind(ref.type, ref.id, scopedId, scopedId)
		.first<WikiPageRow>()
}

export async function findPageByModSlug(
	db: WikiDatabase,
	modId: string,
	slug: string
): Promise<WikiPageRow | null> {
	return db
		.prepare(
			`SELECT ${PAGE_COLUMNS} FROM wiki_pages WHERE page_type = 'mod' AND mod_id = ? AND slug = ?
			AND NOT EXISTS (SELECT 1 FROM wiki_identity_archives a WHERE a.page_id = wiki_pages.id) LIMIT 1`
		)
		.bind(modId, slug)
		.first<WikiPageRow>()
}

export async function listSectionsByPage(
	db: WikiDatabase,
	pageId: string
): Promise<WikiSectionRow[]> {
	const { results } = await db
		.prepare(
			`SELECT ${SECTION_COLUMNS} FROM wiki_sections WHERE page_id = ? ORDER BY sort_order, section_key`
		)
		.bind(pageId)
		.all<WikiSectionRow>()
	return results
}

export async function findSectionById(
	db: WikiDatabase,
	sectionId: string
): Promise<WikiSectionRow | null> {
	return db
		.prepare(`SELECT ${SECTION_COLUMNS} FROM wiki_sections WHERE id = ? LIMIT 1`)
		.bind(sectionId)
		.first<WikiSectionRow>()
}

export async function findSectionByKey(
	db: WikiDatabase,
	pageId: string,
	sectionKey: string
): Promise<WikiSectionRow | null> {
	return db
		.prepare(
			`SELECT ${SECTION_COLUMNS} FROM wiki_sections WHERE page_id = ? AND section_key = ? LIMIT 1`
		)
		.bind(pageId, sectionKey)
		.first<WikiSectionRow>()
}

/** One query for every translation of a page in a single locale, joined with its head revision. */
export async function listTranslationsByPage(
	db: WikiDatabase,
	pageId: string,
	locale: WikiLocale
): Promise<WikiTranslationRow[]> {
	const { results } = await db
		.prepare(
			`SELECT t.id, t.section_id, t.locale, t.title, t.content, t.status, t.current_revision_id, t.version,
				t.created_at, t.updated_at
			FROM wiki_section_translations t
			JOIN wiki_sections s ON s.id = t.section_id
			WHERE s.page_id = ? AND t.locale = ?`
		)
		.bind(pageId, locale)
		.all<WikiTranslationRow>()
	return results
}

export async function listLocalesByPage(
	db: WikiDatabase,
	pageId: string
): Promise<{ section_id: string; locale: WikiLocale }[]> {
	const { results } = await db
		.prepare(
			`SELECT t.section_id, t.locale FROM wiki_section_translations t
			JOIN wiki_sections s ON s.id = t.section_id WHERE s.page_id = ?`
		)
		.bind(pageId)
		.all<{ section_id: string; locale: WikiLocale }>()
	return results
}

export async function countPendingProposalsByPage(
	db: WikiDatabase,
	pageId: string
): Promise<{ translation_id: string; total: number }[]> {
	const { results } = await db
		.prepare(
			`SELECT p.translation_id, COUNT(*) AS total FROM wiki_edit_proposals p
			JOIN wiki_section_translations t ON t.id = p.translation_id
			JOIN wiki_sections s ON s.id = t.section_id
			WHERE s.page_id = ? AND p.status IN ('pending', 'conflict') GROUP BY p.translation_id`
		)
		.bind(pageId)
		.all<{ translation_id: string; total: number }>()
	return results
}

export async function findTranslation(
	db: WikiDatabase,
	translationId: string
): Promise<WikiTranslationRow | null> {
	return db
		.prepare(`SELECT ${TRANSLATION_COLUMNS} FROM wiki_section_translations WHERE id = ? LIMIT 1`)
		.bind(translationId)
		.first<WikiTranslationRow>()
}

export async function findTranslationBySectionLocale(
	db: WikiDatabase,
	sectionId: string,
	locale: WikiLocale
): Promise<WikiTranslationRow | null> {
	return db
		.prepare(
			`SELECT ${TRANSLATION_COLUMNS} FROM wiki_section_translations WHERE section_id = ? AND locale = ? LIMIT 1`
		)
		.bind(sectionId, locale)
		.first<WikiTranslationRow>()
}

export async function listTranslationsBySection(
	db: WikiDatabase,
	sectionId: string
): Promise<WikiTranslationRow[]> {
	const { results } = await db
		.prepare(
			`SELECT ${TRANSLATION_COLUMNS} FROM wiki_section_translations WHERE section_id = ? ORDER BY locale`
		)
		.bind(sectionId)
		.all<WikiTranslationRow>()
	return results
}

export async function findRevisionsByIds(
	db: WikiDatabase,
	ids: string[]
): Promise<Map<string, WikiRevisionRow>> {
	if (ids.length === 0) return new Map()
	const placeholders = ids.map(() => '?').join(', ')
	const { results } = await db
		.prepare(`SELECT ${REVISION_COLUMNS} FROM wiki_revisions WHERE id IN (${placeholders})`)
		.bind(...ids)
		.all<WikiRevisionRow>()
	return new Map(results.map((row) => [row.id, row]))
}

export async function listRevisionsByTranslation(
	db: WikiDatabase,
	translationId: string,
	limit = 50,
	offset = 0
): Promise<WikiRevisionRow[]> {
	const { results } = await db
		.prepare(
			`SELECT ${REVISION_COLUMNS} FROM wiki_revisions WHERE translation_id = ? ORDER BY revision_no DESC LIMIT ? OFFSET ?`
		)
		.bind(translationId, limit, offset)
		.all<WikiRevisionRow>()
	return results
}

export async function maxRevisionNo(db: WikiDatabase, translationId: string): Promise<number> {
	const row = await db
		.prepare('SELECT COALESCE(MAX(revision_no), 0) AS value FROM wiki_revisions WHERE translation_id = ?')
		.bind(translationId)
		.first<{ value: number }>()
	return Number(row?.value ?? 0)
}

export async function insertPage(db: WikiDatabase, input: PageInsert): Promise<void> {
	await db
		.prepare(
			'INSERT INTO wiki_pages (id, mod_id, entity_type, entity_id, slug, page_type) VALUES (?, ?, ?, ?, ?, ?)'
		)
		.bind(
			input.id,
			input.modId,
			input.entityType,
			input.entityId,
			input.slug,
			input.pageType
		)
		.run()
}

export async function insertSection(
	db: WikiDatabase,
	input: {
		id: string
		pageId: string
		key: string
		contentType: ContentType
		sortOrder: number
		headingLevel?: number
	}
): Promise<void> {
	await db
		.prepare(
			'INSERT INTO wiki_sections (id, page_id, section_key, content_type, sort_order, heading_level) VALUES (?, ?, ?, ?, ?, ?)'
		)
		.bind(input.id, input.pageId, input.key, input.contentType, input.sortOrder, input.headingLevel ?? 2)
		.run()
}

export async function insertTranslation(
	db: WikiDatabase,
	input: TranslationInsert
): Promise<void> {
	await db
		.prepare(
			'INSERT INTO wiki_section_translations (id, section_id, locale, title, content, status) VALUES (?, ?, ?, ?, ?, ?)'
		)
		.bind(input.id, input.sectionId, input.locale, input.title, input.content, input.status)
		.run()
}

export async function insertRevision(db: WikiDatabase, input: RevisionInsert): Promise<void> {
	await db
		.prepare(
			'INSERT INTO wiki_revisions (id, translation_id, revision_no, parent_revision_id, title, content, summary, editor_id, source_type, source_reference) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
		)
		.bind(
			input.id,
			input.translationId,
			input.revisionNo,
			input.parentRevisionId,
			input.title,
			input.content,
			input.summary,
			input.editorId,
			input.sourceType,
			input.sourceReference ?? null
		)
		.run()
}

// A conditional UPDATE that affects zero rows is not an error in database, so callers must inspect `changes`.
export async function linkCurrentRevision(
	db: WikiDatabase,
	translationId: string,
	expectedVersion: number,
	revisionId: string,
	title: string,
	content: string,
	status: TranslationStatus
): Promise<number> {
	const result = await db
		.prepare(
			`UPDATE wiki_section_translations SET current_revision_id = ?, title = ?, content = ?, status = ?,
			version = version + 1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
			WHERE id = ? AND version = ?`
		)
		.bind(revisionId, title, content, status, translationId, expectedVersion)
		.run()
	return Number(result.meta?.changes ?? 0)
}

export interface SourceOverviewRow extends WikiSectionSourceRow {
	section_key: string
	page_id: string
	slug: string
	mod_id: string | null
	locale: WikiLocale
	version: number
	current_revision_id: string | null
	current_content: string | null
}

export async function listSourceOverviewRows(
	db: WikiDatabase
): Promise<SourceOverviewRow[]> {
	const { results } = await db
		.prepare(
			`SELECT src.id, src.translation_id, src.source_type, src.source_path, src.source_hash, src.source_content,
				src.source_mod_version, src.source_status, src.last_synced_at, src.created_at, src.updated_at,
				sec.section_key, sec.page_id, tr.locale, tr.version, tr.current_revision_id,
				p.slug, p.mod_id, rev.content AS current_content
			FROM wiki_section_sources src
			JOIN wiki_section_translations tr ON tr.id = src.translation_id
			JOIN wiki_sections sec ON sec.id = tr.section_id
			JOIN wiki_pages p ON p.id = sec.page_id
			LEFT JOIN wiki_revisions rev ON rev.id = tr.current_revision_id
			ORDER BY src.source_path`
		)
		.all<SourceOverviewRow>()
	return results
}

export async function findSourceByPath(
	db: WikiDatabase,
	sourcePath: string
): Promise<WikiSectionSourceRow | null> {
	return db
		.prepare(`SELECT ${SOURCE_COLUMNS} FROM wiki_section_sources WHERE source_path = ? LIMIT 1`)
		.bind(sourcePath)
		.first<WikiSectionSourceRow>()
}

export async function findSourceByTranslation(
	db: WikiDatabase,
	translationId: string
): Promise<WikiSectionSourceRow | null> {
	return db
		.prepare(`SELECT ${SOURCE_COLUMNS} FROM wiki_section_sources WHERE translation_id = ? LIMIT 1`)
		.bind(translationId)
		.first<WikiSectionSourceRow>()
}

export async function listSources(db: WikiDatabase): Promise<WikiSectionSourceRow[]> {
	const { results } = await db
		.prepare(`SELECT ${SOURCE_COLUMNS} FROM wiki_section_sources ORDER BY source_path`)
		.all<WikiSectionSourceRow>()
	return results
}

export async function insertSource(db: WikiDatabase, input: SourceInsert): Promise<void> {
	await db
		.prepare(
			'INSERT INTO wiki_section_sources (id, translation_id, source_path, source_hash, source_content, source_mod_version) VALUES (?, ?, ?, ?, ?, ?)'
		)
		.bind(
			input.id,
			input.translationId,
			input.sourcePath,
			input.sourceHash,
			input.sourceContent,
			input.modVersion
		)
		.run()
}

export async function updateSourceSync(
	db: WikiDatabase,
	id: string,
	input: {
		path?: string
		hash: string
		content: string
		modVersion: string | null
		status: SourceStatus
	}
): Promise<void> {
	await db
		.prepare(
			`UPDATE wiki_section_sources SET source_path = COALESCE(?, source_path), source_hash = ?, source_content = ?,
			source_mod_version = ?, source_status = ?, last_synced_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
			updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`
		)
		.bind(input.path ?? null, input.hash, input.content, input.modVersion, input.status, id)
		.run()
}

export async function findOpenSourceUpdate(
	db: WikiDatabase,
	sourceId: string,
	incomingHash: string
): Promise<WikiSourceUpdateRow | null> {
	return db
		.prepare(
			`SELECT ${UPDATE_COLUMNS} FROM wiki_source_updates WHERE source_id = ? AND incoming_hash = ? AND status IN ('pending', 'conflict') LIMIT 1`
		)
		.bind(sourceId, incomingHash)
		.first<WikiSourceUpdateRow>()
}

export async function insertSourceUpdate(
	db: WikiDatabase,
	input: SourceUpdateInsert
): Promise<void> {
	await db
		.prepare(
			'INSERT INTO wiki_source_updates (id, source_id, translation_id, base_content, current_content, incoming_content, base_hash, incoming_hash, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
		)
		.bind(
			input.id,
			input.sourceId,
			input.translationId,
			input.baseContent,
			input.currentContent,
			input.incomingContent,
			input.baseHash,
			input.incomingHash,
			input.status
		)
		.run()
}

export async function findSourceUpdateById(
	db: WikiDatabase,
	id: string
): Promise<WikiSourceUpdateRow | null> {
	return db
		.prepare(`SELECT ${UPDATE_COLUMNS} FROM wiki_source_updates WHERE id = ? LIMIT 1`)
		.bind(id)
		.first<WikiSourceUpdateRow>()
}

export async function setSourceUpdateReview(
	db: WikiDatabase,
	id: string,
	input: {
		status: SourceUpdateStatus
		reviewedBy: string
		reviewNote: string | null
		publishedRevisionId: string | null
	}
): Promise<number> {
	const result = await db
		.prepare(
			`UPDATE wiki_source_updates
			SET status = ?, reviewed_by = ?, review_note = ?, reviewed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), published_revision_id = ?
			WHERE id = ? AND status IN ('pending', 'conflict')`
		)
		.bind(input.status, input.reviewedBy, input.reviewNote, input.publishedRevisionId, id)
		.run()
	return Number(result.meta?.changes ?? 0)
}

export async function listSourceUpdates(
	db: WikiDatabase,
	limit = 50
): Promise<WikiSourceUpdateRow[]> {
	const { results } = await db
		.prepare(
			`SELECT ${UPDATE_COLUMNS} FROM wiki_source_updates ORDER BY created_at DESC LIMIT ?`
		)
		.bind(limit)
		.all<WikiSourceUpdateRow>()
	return results
}

export interface SourceUpdateOverviewRow extends WikiSourceUpdateRow {
	locale: WikiLocale
	section_key: string
	page_id: string
	slug: string
	mod_id: string | null
	source_path: string
}

export async function listSourceUpdateOverviewRows(
	db: WikiDatabase,
	limit = 50,
	pageId?: string | null
): Promise<SourceUpdateOverviewRow[]> {
	const { results } = await db
		.prepare(
			`SELECT u.id, u.source_id, u.translation_id, u.base_content, u.current_content, u.incoming_content,
				u.base_hash, u.incoming_hash, u.incoming_mod_version, u.status, u.reviewed_by, u.review_note,
				u.created_at, u.reviewed_at, u.published_revision_id,
				tr.locale, sec.section_key, sec.page_id, p.slug, p.mod_id, src.source_path
			FROM wiki_source_updates u
			JOIN wiki_section_translations tr ON tr.id = u.translation_id
			JOIN wiki_sections sec ON sec.id = tr.section_id
			JOIN wiki_pages p ON p.id = sec.page_id
			JOIN wiki_section_sources src ON src.id = u.source_id
			WHERE (? IS NULL OR sec.page_id = ?)
			ORDER BY u.created_at DESC LIMIT ?`
		)
		.bind(pageId ?? null, pageId ?? null, limit)
		.all<SourceUpdateOverviewRow>()
	return results
}

export async function insertAuditLog(
	db: WikiDatabase,
	input: {
		id: string
		actorId: string | null
		action: string
		targetType: string
		targetId: string
		metadata?: unknown
	}
): Promise<void> {
	await db
		.prepare(
			'INSERT INTO wiki_audit_logs (id, actor_id, action, target_type, target_id, metadata_json) VALUES (?, ?, ?, ?, ?, ?)'
		)
		.bind(
			input.id,
			input.actorId,
			input.action,
			input.targetType,
			input.targetId,
			JSON.stringify(input.metadata ?? {})
		)
		.run()
}

async function countRows(db: WikiDatabase, sql: string, ...params: unknown[]): Promise<number> {
	const row = await db
		.prepare(sql)
		.bind(...params)
		.first<{ value: number }>()
	return Number(row?.value ?? 0)
}

export function createCommentStore(db: WikiDatabase): CommentStore {
	return {
		async listTopLevel({ targetType, targetId, limit, offset }): Promise<CommentRow[]> {
			const { results } = await db
				.prepare(
					`SELECT ${COMMENT_COLUMNS} FROM comments
					WHERE target_type = ? AND target_id = ? AND parent_id IS NULL
					AND NOT EXISTS (SELECT 1 FROM wiki_comment_identity_archives a WHERE a.comment_id = comments.id)
					ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`
				)
				.bind(targetType, targetId, limit, offset)
				.all<CommentRow>()
			return results
		},

		async listReplies(parentIds: string[]): Promise<CommentRow[]> {
			if (parentIds.length === 0) return []
			const placeholders = parentIds.map(() => '?').join(', ')
			const { results } = await db
				.prepare(`SELECT ${COMMENT_COLUMNS} FROM comments WHERE parent_id IN (${placeholders}) ORDER BY created_at, id`)
				.bind(...parentIds)
				.all<CommentRow>()
			return results
		},

		countTopLevel(targetType: CommentTargetType, targetId: string): Promise<number> {
			return countRows(
				db,
				`SELECT COUNT(*) AS value FROM comments WHERE target_type = ? AND target_id = ? AND parent_id IS NULL
				AND NOT EXISTS (SELECT 1 FROM wiki_comment_identity_archives a WHERE a.comment_id = comments.id)`,
				targetType,
				targetId
			)
		},

		async findComment(id: string): Promise<CommentRow | null> {
			return db
				.prepare(`SELECT ${COMMENT_COLUMNS} FROM comments WHERE id = ? LIMIT 1`)
				.bind(id)
				.first<CommentRow>()
		},

		async targetExists(targetType: CommentTargetType, targetId: string): Promise<boolean> {
			if (targetType === 'card') return true
			const row = await db
				.prepare('SELECT 1 AS present FROM wiki_sections WHERE id = ? LIMIT 1')
				.bind(targetId)
				.first<{ present: number }>()
			return row !== null
		},

		countRecentByToken(tokenHash: string, since: string): Promise<number> {
			return countRows(
				db,
				'SELECT COUNT(*) AS value FROM comments WHERE author_token_hash = ? AND created_at >= ?',
				tokenHash,
				since
			)
		},

		countRecentByIp(ipHash: string, since: string): Promise<number> {
			return countRows(
				db,
				'SELECT COUNT(*) AS value FROM comments WHERE author_ip_hash = ? AND created_at >= ?',
				ipHash,
				since
			)
		},

		async insertComment(input: CommentInsert): Promise<void> {
			// Count and insertion form one SQL statement, so parallel requests cannot all pass
			// a separate rate check before any insert is visible.
			const result = await db
				.prepare(
					`INSERT INTO comments (id, target_type, target_id, parent_id, author_name, author_user_id, author_avatar_url, author_token_hash, author_ip_hash, content)
					SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
					WHERE (SELECT COUNT(*) FROM comments WHERE author_token_hash = ?
					AND created_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-60 seconds')) < ?
					AND (? IS NULL OR (SELECT COUNT(*) FROM comments WHERE author_ip_hash = ?
					AND created_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-60 seconds')) < ?)`
				)
				.bind(
					input.id,
					input.targetType,
					input.targetId,
					input.parentId,
					input.authorName,
					input.authorUserId,
					input.authorAvatarUrl,
					input.authorTokenHash,
					input.authorIpHash,
					input.content,
					input.authorTokenHash, COMMENT_RATE_LIMIT_PER_TOKEN,
					input.authorIpHash, input.authorIpHash, COMMENT_RATE_LIMIT_PER_IP
				)
				.run()
			if (!Number(result.meta?.changes ?? 0)) throw new CommentError(429, 'comment rate limit exceeded')
		},

		async updateContent(id: string, owner, content: string, expected): Promise<number> {
			const result = await db
				.prepare(
					`UPDATE comments SET content = ?, updated_at = CASE
					WHEN strftime('%Y-%m-%dT%H:%M:%fZ', 'now') <= updated_at THEN strftime('%Y-%m-%dT%H:%M:%fZ', updated_at, '+0.001 seconds')
					ELSE strftime('%Y-%m-%dT%H:%M:%fZ', 'now') END
					WHERE id = ? AND status = 'visible'
					AND (author_token_hash = ? OR author_user_id = ?)
					AND (? IS NULL OR (updated_at = ? AND content = ?))`
				)
				.bind(content, id, owner.tokenHash, owner.userId,
					expected?.updatedAt ?? null, expected?.updatedAt ?? null, expected?.content ?? null)
				.run()
			return Number(result.meta?.changes ?? 0)
		},

		async softDelete(id: string, owner): Promise<number> {
			const results = await db.batch([
				db.prepare(`UPDATE comments SET status = 'deleted', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
					WHERE id = ? AND status = 'visible'
					AND (author_token_hash = ? OR author_user_id = ?)`)
					.bind(id, owner.tokenHash, owner.userId),
				db.prepare(`INSERT INTO wiki_audit_logs (id, actor_id, action, target_type, target_id, metadata_json)
					SELECT ?, NULL, 'comment.delete', 'comment', id,
					json_object('targetType', target_type, 'targetId', target_id, 'authorName', author_name)
					FROM comments WHERE id = ? AND changes() = 1`).bind(crypto.randomUUID(), id)
			])
			return Number(results[0].meta?.changes ?? 0)
		},

		async insertAuditLog(input): Promise<void> {
			await insertAuditLog(db, input)
		}
	}
}
