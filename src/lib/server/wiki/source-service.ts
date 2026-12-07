import type { WikiLocale } from '#lib/wiki-locale'
import {
	listSourceOverviewRows,
	listSourceUpdateOverviewRows,
	type SourceOverviewRow,
	type SourceUpdateOverviewRow
} from './repository'
import type { WikiSourceUpdateRow } from './types'

export interface SourceSummary {
	sourceId: string
	translationId: string
	sourcePath: string
	modId: string | null
	modVersion: string | null
	pageSlug: string
	sectionKey: string
	locale: WikiLocale
	sourceStatus: string
	sourceHash: string
	currentVersion: number
	hasCommunityDrift: boolean
	lastSyncedAt: string
}

export interface SourceUpdateSummary {
	id: string
	sourceId: string
	translationId: string
	locale: WikiLocale
	sectionKey: string
	pageSlug: string
	sourcePath: string
	status: WikiSourceUpdateRow['status']
	baseHash: string
	incomingHash: string
	createdAt: string
	publishedRevisionId: string | null
}

export function summarizeSource(row: SourceOverviewRow): SourceSummary {
	return {
		sourceId: row.id,
		translationId: row.translation_id,
		sourcePath: row.source_path,
		modId: row.mod_id,
		modVersion: row.source_mod_version,
		pageSlug: row.slug,
		sectionKey: row.section_key,
		locale: row.locale,
		sourceStatus: row.source_status,
		sourceHash: row.source_hash,
		currentVersion: row.version,
		hasCommunityDrift:
			row.current_content !== null && row.current_content !== row.source_content,
		lastSyncedAt: row.last_synced_at
	}
}

export function summarizeSourceUpdate(row: SourceUpdateOverviewRow): SourceUpdateSummary {
	return {
		id: row.id,
		sourceId: row.source_id,
		translationId: row.translation_id,
		locale: row.locale,
		sectionKey: row.section_key,
		pageSlug: row.slug,
		sourcePath: row.source_path,
		status: row.status,
		baseHash: row.base_hash,
		incomingHash: row.incoming_hash,
		createdAt: row.created_at,
		publishedRevisionId: row.published_revision_id
	}
}

export async function getSourceOverview(db: WikiDatabase): Promise<SourceSummary[]> {
	const rows = await listSourceOverviewRows(db)
	return rows.map(summarizeSource)
}

export async function getSourceUpdates(db: WikiDatabase, pageId?: string | null): Promise<SourceUpdateSummary[]> {
	const rows = await listSourceUpdateOverviewRows(db, 50, pageId)
	return rows.map(summarizeSourceUpdate)
}
