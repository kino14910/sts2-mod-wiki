import type { ProposalStatus, ProposalView } from '#lib/wiki-collaboration'
import { requirePermission, WikiCollaborationError, type MaybeActor } from './access'
import type { WikiEditStore } from './collaboration-types'
import { toProposalView } from './collaboration-view'
import { publishRevision } from './publish-service'

export const MAX_REVIEW_NOTE_LENGTH = 500

export interface ListProposalsInput {
	status?: ProposalStatus[]
	translationId?: string | null
	sectionId?: string | null
	pageId?: string | null
	submittedBy?: string | null
	limit?: number
	offset?: number
}

function normalizePaging(value: number | undefined, fallback: number, max: number): number {
	if (value === undefined || !Number.isFinite(value)) return fallback
	return Math.min(max, Math.max(1, Math.trunc(value)))
}

function normalizeNote(value: unknown): string {
	if (value === undefined || value === null || value === '') return ''
	if (typeof value !== 'string') throw new WikiCollaborationError(400, 'Invalid review note', 'BAD_NOTE')
	const note = value.replace(/\r\n?/g, '\n').trim()
	if (note.length > MAX_REVIEW_NOTE_LENGTH)
		throw new WikiCollaborationError(400, 'Review note is too long', 'BAD_NOTE')
	return note
}

export async function listProposals(
	store: WikiEditStore,
	input: ListProposalsInput = {}
): Promise<ProposalView[]> {
	const rows = await store.listProposals({
		status: input.status,
		translationId: input.translationId ?? null,
		sectionId: input.sectionId ?? null,
		pageId: input.pageId ?? null,
		submittedBy: input.submittedBy ?? null,
		limit: normalizePaging(input.limit, 30, 100),
		offset: Number.isFinite(input.offset ?? 0) ? Math.max(0, Math.trunc(input.offset ?? 0)) : 0
	})
	return rows.map((row) => toProposalView(row))
}

export async function getProposal(
	store: WikiEditStore,
	proposalId: string
): Promise<ProposalView | null> {
	const row = await store.findProposal(proposalId)
	return row ? toProposalView(row) : null
}

export interface ReviewProposalInput {
	proposalId: string
	decision: unknown
	note?: unknown
	actor: MaybeActor
}

/**
 * Approving publishes a NEW revision and records reviewer/time/result. Rejecting only changes
 * proposal status. A stale base_version is turned into a conflict instead of overwriting
 * content published during the review.
 */
export async function reviewProposal(
	store: WikiEditStore,
	input: ReviewProposalInput
): Promise<ProposalView> {
	const actor = requirePermission(input.actor, 'wiki:proposal:review')
	const note = normalizeNote(input.note)
	if (input.decision !== 'approve' && input.decision !== 'reject')
		throw new WikiCollaborationError(400, 'decision must be approve or reject', 'BAD_DECISION')
	if (!input.proposalId || input.proposalId.length > 191)
		throw new WikiCollaborationError(400, 'Invalid proposal id', 'BAD_PROPOSAL')

	const proposal = await store.findProposal(input.proposalId)
	if (!proposal) throw new WikiCollaborationError(404, 'Proposal not found', 'NOT_FOUND')
	if (proposal.status !== 'pending')
		throw new WikiCollaborationError(409, 'Proposal was already reviewed', 'ALREADY_REVIEWED')

	const translation = await store.findTranslation(proposal.translationId)
	if (!translation) throw new WikiCollaborationError(404, 'Translation not found', 'TRANSLATION_NOT_FOUND')
	if (input.decision === 'approve' && translation.version !== proposal.baseVersion)
		return markConflict(store, proposal.id, actor.userId, translation.version, proposal.baseVersion)

	const now = new Date().toISOString()
	if (input.decision === 'reject') {
		const changes = await store.setProposalStatus(proposal.id, {
			status: 'rejected',
			reviewedBy: actor.userId,
			reviewNote: note || null,
			reviewedAt: now,
			onlyIfStatus: 'pending',
			audit: { actorId: actor.userId, action: 'wiki.proposal.reject', metadata: { translationId: proposal.translationId, note } }
		})
		if (changes === 0)
			throw new WikiCollaborationError(409, 'Proposal was reviewed concurrently', 'ALREADY_REVIEWED')
	} else {
		try {
			await publishRevision(store, {
				translationId: proposal.translationId,
				expectedVersion: proposal.baseVersion,
				title: proposal.proposedTitle,
				content: proposal.proposedContent,
				summary: proposal.summary,
				editorId: proposal.submittedBy,
				sourceType: 'community',
				sourceReference: `proposal:${proposal.id}`,
				actorId: actor.userId,
				action: 'wiki.proposal.approve',
				proposalId: proposal.id,
				reviewNote: note || null
			})
		} catch (cause) {
			if (cause instanceof WikiCollaborationError && cause.code === 'VERSION_CONFLICT') {
				const current = await store.findTranslation(proposal.translationId)
				return markConflict(store, proposal.id, actor.userId, current?.version ?? translation.version, proposal.baseVersion)
			}
			throw cause
		}
	}

	const updated = await store.findProposal(proposal.id)
	if (!updated) throw new WikiCollaborationError(404, 'Proposal not found', 'NOT_FOUND')
	return toProposalView(updated)
}

async function markConflict(
	store: WikiEditStore,
	proposalId: string,
	reviewerId: string,
	currentVersion: number,
	baseVersion: number
): Promise<ProposalView> {
	const changes = await store.setProposalStatus(proposalId, {
		status: 'conflict',
		reviewNote: `Published version changed from ${baseVersion} to ${currentVersion}`,
		// Status is informational here; the section was not published by this review.
		reviewedAt: new Date().toISOString(),
		reviewedBy: reviewerId,
		onlyIfStatus: 'pending',
		audit: { actorId: reviewerId, action: 'wiki.proposal.conflict', metadata: { currentVersion, baseVersion } }
	})
	if (!changes) throw new WikiCollaborationError(409, 'Proposal was reviewed concurrently', 'ALREADY_REVIEWED')
	const row = await store.findProposal(proposalId)
	if (!row) throw new WikiCollaborationError(404, 'Proposal not found', 'NOT_FOUND')
	return toProposalView(row)
}

export async function withdrawProposal(store: WikiEditStore, proposalId: string, maybeActor: MaybeActor): Promise<ProposalView> {
	const actor = requirePermission(maybeActor, 'wiki:proposal:create')
	const row = await store.findProposal(proposalId)
	if (!row) throw new WikiCollaborationError(404, 'Proposal not found', 'NOT_FOUND')
	if (row.submittedBy !== actor.userId) throw new WikiCollaborationError(403, 'Only the author can withdraw this proposal', 'FORBIDDEN')
	if (row.status !== 'pending' && row.status !== 'conflict')
		throw new WikiCollaborationError(409, 'Proposal was already resolved', 'ALREADY_REVIEWED')
	const changed = await store.setProposalStatus(proposalId, {
		status: 'withdrawn', onlyIfStatus: row.status, reviewedAt: new Date().toISOString(),
		audit: { actorId: actor.userId, action: 'wiki.proposal.withdraw' }
	})
	if (!changed) throw new WikiCollaborationError(409, 'Proposal changed concurrently', 'ALREADY_REVIEWED')
	return toProposalView({ ...row, status: 'withdrawn' })
}
