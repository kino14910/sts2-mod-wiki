import type { RevisionSourceType } from '#lib/entities'
import type { ProposalStatus } from '#lib/wiki-collaboration'
import type { WikiLocale } from '#lib/wiki-locale'
import type { ContentType, TranslationStatus } from './types'

export interface TranslationState {
	id: string
	sectionId: string
	pageId: string
	sectionKey: string
	contentType: ContentType
	locale: WikiLocale
	title: string
	content: string
	status: TranslationStatus
	version: number
	currentRevisionId: string | null
	identityArchived?: boolean
	updatedAt: string
}

export interface RevisionState {
	id: string
	translationId: string
	locale: WikiLocale
	revisionNo: number
	parentRevisionId: string | null
	title: string
	content: string
	summary: string
	editorId: string | null
	editorName: string | null
	sourceType: RevisionSourceType
	sourceReference: string | null
	createdAt: string
}

export interface ProposalState {
	id: string
	translationId: string
	sectionId: string
	sectionKey: string
	locale: WikiLocale
	baseRevisionId: string | null
	baseVersion: number
	proposedTitle: string
	proposedContent: string
	currentTitle: string
	currentContent: string
	summary: string
	submittedBy: string
	submittedByName: string
	status: ProposalStatus
	reviewedBy: string | null
	reviewedByName: string | null
	reviewNote: string | null
	createdAt: string
	reviewedAt: string | null
	publishedRevisionId: string | null
}

export interface NewProposal {
	id: string
	translationId: string
	baseRevisionId: string | null
	baseVersion: number
	proposedTitle: string
	proposedContent: string
	summary: string
	submittedBy: string
	createdAt: string
}

export interface ProposalStatusUpdate {
	status: ProposalStatus
	reviewedBy?: string | null
	reviewedByName?: string | null
	reviewNote?: string | null
	reviewedAt?: string | null
	publishedRevisionId?: string | null
	/** Optimistic guard: only update a proposal that is still in this state. */
	onlyIfStatus?: ProposalStatus
	audit?: { actorId: string; action: string; metadata?: unknown }
}

export interface PublishInput {
	revisionId: string
	translationId: string
	revisionNo: number
	parentRevisionId: string | null
	title: string
	content: string
	summary: string
	editorId: string | null
	sourceType: RevisionSourceType
	sourceReference: string | null
	expectedVersion: number
	createdAt: string
	/** Set when approval publishes a member proposal. */
	proposalId?: string | null
	reviewNote?: string | null
	actorId?: string | null
	action?: string
	/** Source approval is committed with publication, baseline and review state. */
	sourceUpdate?: {
		id: string
		sourceId: string
		baseHash: string
		incomingHash: string
		modVersion: string | null
	}
}

export interface PublishResult {
	published: boolean
	version: number
	/** True when the conditional version check failed; no revision remains linked. */
	conflict: boolean
}

export interface WikiEditStore {
	findTranslation(translationId: string): Promise<TranslationState | null>
	findRevision(revisionId: string): Promise<RevisionState | null>
	listRevisions(translationId: string, limit: number, offset: number): Promise<RevisionState[]>
	maxRevisionNo(translationId: string): Promise<number>
	listProposals(filter: {
		status?: ProposalStatus[]
		translationId?: string | null
		sectionId?: string | null
		pageId?: string | null
		submittedBy?: string | null
		limit: number
		offset: number
	}): Promise<ProposalState[]>
	findProposal(proposalId: string): Promise<ProposalState | null>
	insertProposal(input: NewProposal): Promise<void>
	setProposalStatus(proposalId: string, update: ProposalStatusUpdate): Promise<number>
	publish(input: PublishInput): Promise<PublishResult>
	insertAuditLog(input: {
		id: string
		actorId: string | null
		action: string
		targetType: string
		targetId: string
		metadata?: unknown
	}): Promise<void>
}
