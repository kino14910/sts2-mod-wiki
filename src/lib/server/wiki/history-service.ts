import type { DiffResult, RevisionView, TranslationEditResult } from '#lib/wiki-collaboration'
import { diffLines } from '#lib/wiki-diff'
import { requirePermission, WikiCollaborationError, type MaybeActor } from './access'
import type { WikiEditStore } from './collaboration-types'
import { toRevisionView } from './collaboration-view'
import { publishRevision } from './publish-service'
import { MAX_EDIT_SUMMARY_LENGTH, normalizeBaseVersion } from './edit-service'

export interface RevisionDiffView {
	revision: RevisionView
	/** Content of the parent revision (empty string for the first revision). */
	parentContent: string
	diff: DiffResult
}

export async function listTranslationHistory(
	store: WikiEditStore,
	translationId: string,
	limit = 30,
	offset = 0
): Promise<RevisionView[]> {
	const rows = await store.listRevisions(
		translationId,
		Number.isFinite(limit) ? Math.min(100, Math.max(1, Math.trunc(limit))) : 30,
		Number.isFinite(offset) ? Math.max(0, Math.trunc(offset)) : 0
	)
	return rows.map(toRevisionView)
}

export async function getRevisionDiff(
	store: WikiEditStore,
	translationId: string,
	revisionId: string
): Promise<RevisionDiffView | null> {
	const revision = await store.findRevision(revisionId)
	if (!revision || revision.translationId !== translationId) return null
	const parent = revision.parentRevisionId
		? await store.findRevision(revision.parentRevisionId)
		: null
	const parentContent = parent?.content ?? ''
	return {
		revision: toRevisionView(revision),
		parentContent,
		diff: diffLines(parentContent, revision.content)
	}
}

export interface RevertInput {
	translationId: string
	revisionId: string
	baseVersion: unknown
	summary?: unknown
	actor: MaybeActor
}

/** A rollback is a NEW published revision that copies historical content. History is never deleted. */
export async function revertToRevision(
	store: WikiEditStore,
	input: RevertInput
): Promise<TranslationEditResult> {
	const actor = requirePermission(input.actor, 'wiki:revision:revert')
	const baseVersion = normalizeBaseVersion(input.baseVersion)
	if (!input.translationId || !input.revisionId)
		throw new WikiCollaborationError(400, 'translationId and revisionId are required', 'BAD_INPUT')
	const summaryValue = typeof input.summary === 'string' ? input.summary : ''
	const summary = (`Rollback to ${input.revisionId}` + (summaryValue.trim() ? `: ${summaryValue.trim()}` : '')).slice(
		0,
		MAX_EDIT_SUMMARY_LENGTH
	)

	const revision = await store.findRevision(input.revisionId)
	if (!revision || revision.translationId !== input.translationId)
		throw new WikiCollaborationError(404, 'Revision not found for this translation', 'NOT_FOUND')
	const translation = await store.findTranslation(input.translationId)
	if (!translation) throw new WikiCollaborationError(404, 'Translation not found', 'TRANSLATION_NOT_FOUND')
	if (translation.version !== baseVersion)
		throw new WikiCollaborationError(409, 'Section changed since rollback was reviewed', 'VERSION_CONFLICT')
	if (translation.content === revision.content && translation.title === revision.title)
		throw new WikiCollaborationError(400, 'Content already matches this revision', 'NO_CHANGES')

	const published = await publishRevision(store, {
		translationId: input.translationId,
		expectedVersion: baseVersion,
		title: revision.title,
		content: revision.content,
		summary,
		editorId: actor.userId,
		sourceType: 'rollback',
		sourceReference: revision.id,
		actorId: actor.userId,
		action: 'wiki.translation.rollback'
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
