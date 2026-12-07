import { describe, expect, it } from 'vitest'
import { summarizeSource, summarizeSourceUpdate } from './source-service'
import type { SourceOverviewRow, SourceUpdateOverviewRow } from './repository'

const row: SourceOverviewRow = {
	id: 'source-1',
	translation_id: 'translation-1',
	source_type: 'mod',
	source_path: 'content/wiki/cards/bash/eng/overview.md',
	source_hash: 'sha256:base',
	source_content: 'upstream content',
	source_mod_version: '1.0.0',
	source_status: 'active',
	last_synced_at: '2026-01-01T00:00:00.000Z',
	created_at: '2026-01-01T00:00:00.000Z',
	updated_at: '2026-01-01T00:00:00.000Z',
	section_key: 'overview',
	page_id: 'page-1',
	slug: 'card:sts2:Bash',
	mod_id: 'sts2',
	locale: 'eng',
	version: 1,
	current_revision_id: 'revision-1',
	current_content: 'upstream content'
}

const update: SourceUpdateOverviewRow = {
	id: 'update-1',
	source_id: 'source-1',
	translation_id: 'translation-1',
	base_content: 'upstream content',
	current_content: 'community edit',
	incoming_content: 'upstream v2',
	base_hash: 'sha256:base',
	incoming_hash: 'sha256:next',
	incoming_mod_version: '1.1.0',
	status: 'conflict',
	reviewed_by: null,
	review_note: null,
	created_at: '2026-01-02T00:00:00.000Z',
	reviewed_at: null,
	published_revision_id: null,
	locale: 'zhs',
	section_key: 'overview',
	page_id: 'page-1',
	slug: 'card:sts2:Bash',
	mod_id: 'sts2',
	source_path: 'content/wiki/cards/bash/zhs/overview.md'
}

describe('source overview business rules', () => {
	it('reports no drift while published content matches the upstream snapshot', () => {
		const summary = summarizeSource(row)
		expect(summary.hasCommunityDrift).toBe(false)
		expect(summary).toMatchObject({ sourcePath: row.source_path, currentVersion: 1, locale: 'eng', translationId: 'translation-1' })
	})

	it('detects community edits that diverge from the upstream snapshot', () => {
		expect(summarizeSource({ ...row, current_content: 'community edit' }).hasCommunityDrift).toBe(true)
	})

	it('does not claim drift when no formal revision is published', () => {
		expect(summarizeSource({ ...row, current_content: null }).hasCommunityDrift).toBe(false)
	})

	it('summarizes an open update with its language and section', () => {
		expect(summarizeSourceUpdate(update)).toMatchObject({
			id: 'update-1',
			translationId: 'translation-1',
			locale: 'zhs',
			sectionKey: 'overview',
			status: 'conflict',
			sourcePath: 'content/wiki/cards/bash/zhs/overview.md'
		})
	})
})
