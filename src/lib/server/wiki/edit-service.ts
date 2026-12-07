import type { TranslationEditResult } from '#lib/wiki-collaboration'
import { hasPermission } from '#lib/server/auth/permissions'
import { requirePermission, WikiCollaborationError, type MaybeActor } from './access'
import type { WikiEditStore } from './collaboration-types'
import { publishRevision } from './publish-service'
import { validateWikiContent } from './validation'
import { validateSectionContent } from './content-validation'

export const MAX_EDIT_SUMMARY_LENGTH = 500
export const MAX_TITLE_LENGTH = 200

export interface SubmitEditInput {
	translationId: unknown
	title?: unknown
	content: unknown
	baseVersion: unknown
	summary?: unknown
	actor: MaybeActor
}

function normalizeSummary(value: unknown): string {
	if (value === undefined || value === null || value === '') return ''
	if (typeof value !== 'string') throw new WikiCollaborationError(400, 'Invalid summary', 'BAD_SUMMARY')
	const summary = value.replace(/\r\n?/g, '\n').trim()
	if (summary.length > MAX_EDIT_SUMMARY_LENGTH)
		throw new WikiCollaborationError(400, 'Summary is too long', 'BAD_SUMMARY')
	if (/[\u0000-\u001f\u007f]/.test(summary.replaceAll('\n', '')))
		throw new WikiCollaborationError(400, 'Summary contains control characters', 'BAD_SUMMARY')
	return summary
}

export function normalizeTitle(value: unknown, fallback = ''): string {
	if (value === undefined || value === null) return fallback
	if (typeof value !== 'string') throw new WikiCollaborationError(400, 'title must be a string', 'BAD_TITLE')
	const title = value.replace(/\r\n?/g, ' ').trim()
	if (title.length > MAX_TITLE_LENGTH) throw new WikiCollaborationError(400, 'Title is too long', 'BAD_TITLE')
	if (/[\u0000-\u001f\u007f]/.test(title)) throw new WikiCollaborationError(400, 'Title contains control characters', 'BAD_TITLE')
	return title
}

export function normalizeBaseVersion(value: unknown): number {
	if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
		throw new WikiCollaborationError(400, 'baseVersion must be a non-negative integer', 'BAD_VERSION')
	return value
}

/**
 * One translation, one submission. Members create a pending proposal; trusted users publish
 * immediately. Both paths go through the same optimistic version check.
 */
export async function submitTranslationEdit(
	store: WikiEditStore,
	input: SubmitEditInput
): Promise<TranslationEditResult> {
	const actor = requirePermission(input.actor, 'wiki:proposal:create')
	if (typeof input.translationId !== 'string' || input.translationId.length === 0 || input.translationId.length > 191)
		throw new WikiCollaborationError(400, 'Invalid translation id', 'BAD_TRANSLATION')
	if (typeof input.content !== 'string')
		throw new WikiCollaborationError(400, 'content must be a string', 'BAD_CONTENT')
	const contentError = validateWikiContent(input.content)
	if (contentError) throw new WikiCollaborationError(400, contentError, 'BAD_CONTENT')
	const content = input.content.replace(/\r\n?/g, '\n')
	const summary = normalizeSummary(input.summary)
	const baseVersion = normalizeBaseVersion(input.baseVersion)

	const translation = await store.findTranslation(input.translationId)
	if (!translation) throw new WikiCollaborationError(404, 'Translation not found', 'TRANSLATION_NOT_FOUND')
	const title = normalizeTitle(input.title, translation.title)
	validateSectionContent(translation, content)
	if (translation.version !== baseVersion)
		throw new WikiCollaborationError(
			409,
			'Section changed while editing; reload the section and retry',
			'VERSION_CONFLICT'
		)
	if (content === translation.content && title === translation.title)
		throw new WikiCollaborationError(400, 'No changes to submit', 'NO_CHANGES')

	if (!hasPermission(actor, 'wiki:revision:publish')) {
		const proposalId = crypto.randomUUID()
		await store.insertProposal({
			id: proposalId,
			translationId: translation.id,
			baseRevisionId: translation.currentRevisionId,
			baseVersion,
			proposedTitle: title,
			proposedContent: content,
			summary,
			submittedBy: actor.userId,
			createdAt: new Date().toISOString()
		})
		return {
			kind: 'proposed',
			translationId: translation.id,
			sectionId: translation.sectionId,
			locale: translation.locale,
			version: translation.version,
			revisionId: null,
			proposalId
		}
	}

	const published = await publishRevision(store, {
		translationId: translation.id,
		expectedVersion: baseVersion,
		title,
		content,
		summary,
		editorId: actor.userId,
		sourceType: 'community',
		sourceReference: null,
		actorId: actor.userId,
		action: 'wiki.translation.publish.direct'
	})
	return {
		kind: 'published',
		translationId: translation.id,
		sectionId: translation.sectionId,
		locale: translation.locale,
		version: published.version,
		revisionId: published.revisionId,
		proposalId: null
	}
}
