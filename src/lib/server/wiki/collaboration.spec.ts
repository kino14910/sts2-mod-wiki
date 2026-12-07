import { afterEach, describe, expect, it } from 'vitest'
import { submitTranslationEdit } from './edit-service'
import { createTranslation } from './translation-service'
import { getProposal, listProposals, reviewProposal, withdrawProposal } from './review-service'
import { getRevisionDiff, listTranslationHistory, revertToRevision } from './history-service'
import { createWikiEditStore } from './collaboration-repository'
import { sqliteDb, seedSection } from './testing/sqlite-db'

const member = { userId: 'u-member', username: 'Member', role: 'user', status: 'active' } as const
const moderator = { userId: 'u-mod', username: 'Moderator', role: 'moderator', status: 'active' } as const
const connections: ReturnType<typeof sqliteDb>[] = []
afterEach(() => { for (const c of connections.splice(0)) c.close() })

function setup() {
	const c = sqliteDb()
	connections.push(c)
	seedSection(c.sql)
	return { ...c, store: createWikiEditStore(c.db) }
}

describe('translation editing', () => {
	it('turns a member edit into a pending proposal without touching published content', async () => {
		const c = setup()
		const result = await submitTranslationEdit(c.store, {
			translationId: 't-eng', title: 'Overview v2', content: 'member draft', baseVersion: 1, summary: 'typo', actor: member
		})
		expect(result).toMatchObject({ kind: 'proposed', translationId: 't-eng', sectionId: 's1', locale: 'eng', version: 1, revisionId: null })
		expect(await c.store.findTranslation('t-eng')).toMatchObject({ content: 'baseline', title: 'Overview', version: 1 })
		const proposal = await getProposal(c.store, result.proposalId!)
		expect(proposal).toMatchObject({ locale: 'eng', proposedTitle: 'Overview v2', proposedContent: 'member draft', currentContent: 'baseline', status: 'pending' })
	})

	it('publishes trusted edits into the edited locale only', async () => {
		const c = setup()
		const result = await submitTranslationEdit(c.store, {
			translationId: 't-eng', title: 'Overview', content: 'english v2', baseVersion: 1, actor: moderator
		})
		expect(result).toMatchObject({ kind: 'published', version: 2, proposalId: null })
		expect(await c.store.findTranslation('t-eng')).toMatchObject({ content: 'english v2', version: 2, status: 'published' })
		expect(await c.store.findTranslation('t-zhs')).toMatchObject({ content: '基线', version: 1 })
		expect(await c.store.listRevisions('t-eng', 10, 0)).toHaveLength(2)
		expect(await c.store.listRevisions('t-zhs', 10, 0)).toHaveLength(1)
	})

	it('keeps version numbers independent per locale', async () => {
		const c = setup()
		await submitTranslationEdit(c.store, { translationId: 't-zhs', content: '中文 v2', baseVersion: 1, actor: moderator })
		await submitTranslationEdit(c.store, { translationId: 't-zhs', content: '中文 v3', baseVersion: 2, actor: moderator })
		expect(await c.store.findTranslation('t-zhs')).toMatchObject({ version: 3 })
		expect(await c.store.findTranslation('t-eng')).toMatchObject({ version: 1, content: 'baseline' })
	})

	it('rejects a stale base version on both the proposal and the publish path', async () => {
		const c = setup()
		await submitTranslationEdit(c.store, { translationId: 't-eng', content: 'first', baseVersion: 1, actor: moderator })
		await expect(submitTranslationEdit(c.store, { translationId: 't-eng', content: 'second', baseVersion: 1, actor: moderator }))
			.rejects.toMatchObject({ status: 409, code: 'VERSION_CONFLICT' })
		await expect(submitTranslationEdit(c.store, { translationId: 't-eng', content: 'second', baseVersion: 1, actor: member }))
			.rejects.toMatchObject({ status: 409, code: 'VERSION_CONFLICT' })
		expect(await c.store.listRevisions('t-eng', 10, 0)).toHaveLength(2)
	})

	it('refuses edits that change neither title nor content', async () => {
		const c = setup()
		await expect(submitTranslationEdit(c.store, { translationId: 't-eng', title: 'Overview', content: 'baseline', baseVersion: 1, actor: member }))
			.rejects.toMatchObject({ status: 400, code: 'NO_CHANGES' })
	})

	it('requires an authenticated actor with proposal permission', async () => {
		const c = setup()
		await expect(submitTranslationEdit(c.store, { translationId: 't-eng', content: 'x', baseVersion: 1, actor: null }))
			.rejects.toMatchObject({ status: 401 })
		await expect(submitTranslationEdit(c.store, { translationId: 't-eng', content: 'x', baseVersion: 1, actor: { ...member, status: 'suspended' } }))
			.rejects.toMatchObject({ status: 403 })
	})

	it('validates content format per section type', async () => {
		const c = setup()
		c.sql.exec("UPDATE wiki_sections SET content_type = 'table' WHERE id = 's1'")
		await expect(submitTranslationEdit(c.store, { translationId: 't-eng', content: 'not json', baseVersion: 1, actor: moderator }))
			.rejects.toMatchObject({ status: 400, code: 'BAD_CONTENT' })
		await expect(submitTranslationEdit(c.store, { translationId: 't-eng', content: '{"columns":["A"],"rows":[["1"]]}', baseVersion: 1, actor: moderator }))
			.resolves.toMatchObject({ kind: 'published' })
	})

	it('blocks edits while the page identity is archived', async () => {
		const c = setup()
		c.sql.exec("INSERT INTO wiki_identity_archives (page_id, entity_type, legacy_id, original_slug, reason, candidates_json) VALUES ('page','card','Bash','card:Bash','ambiguous','[]')")
		await expect(submitTranslationEdit(c.store, { translationId: 't-eng', content: 'x', baseVersion: 1, actor: moderator }))
			.rejects.toMatchObject({ code: 'IDENTITY_ARCHIVED' })
	})
})

describe('creating a missing translation', () => {
	it('creates an empty draft that the normal edit path can publish', async () => {
		const c = setup()
		c.sql.exec("INSERT INTO wiki_sections (id, page_id, section_key) VALUES ('s2', 'page', 'notes')")
		const created = await createTranslation(c.db, { sectionId: 's2', locale: 'zhs', title: '备注', actor: member })
		expect(created).toMatchObject({ sectionId: 's2', locale: 'zhs', version: 0 })
		expect(await c.store.findTranslation(created.translationId)).toMatchObject({ status: 'draft', content: '', version: 0, currentRevisionId: null })
		const published = await submitTranslationEdit(c.store, {
			translationId: created.translationId, content: '第一条中文备注', baseVersion: 0, actor: moderator
		})
		expect(published).toMatchObject({ kind: 'published', version: 1, locale: 'zhs' })
		expect(await c.store.listRevisions(created.translationId, 10, 0)).toHaveLength(1)
	})

	it('rejects duplicates, unknown sections and unsupported locales', async () => {
		const c = setup()
		await expect(createTranslation(c.db, { sectionId: 's1', locale: 'zhs', actor: member })).rejects.toMatchObject({ status: 409, code: 'TRANSLATION_EXISTS' })
		await expect(createTranslation(c.db, { sectionId: 'missing', locale: 'zhs', actor: member })).rejects.toMatchObject({ status: 404 })
		await expect(createTranslation(c.db, { sectionId: 's1', locale: 'jpn', actor: member })).rejects.toMatchObject({ status: 400, code: 'BAD_LOCALE' })
		await expect(createTranslation(c.db, { sectionId: 's1', locale: 'eng', actor: null })).rejects.toMatchObject({ status: 401 })
	})
})

describe('proposal review', () => {
	it('approves by publishing a new revision and recording the reviewer', async () => {
		const c = setup()
		const submitted = await submitTranslationEdit(c.store, { translationId: 't-eng', title: 'New title', content: 'approved text', baseVersion: 1, actor: member })
		const reviewed = await reviewProposal(c.store, { proposalId: submitted.proposalId!, decision: 'approve', note: 'looks good', actor: moderator })
		expect(reviewed).toMatchObject({ status: 'approved', reviewedBy: 'u-mod', reviewNote: 'looks good' })
		expect(await c.store.findTranslation('t-eng')).toMatchObject({ content: 'approved text', title: 'New title', version: 2 })
		expect(await c.store.listRevisions('t-eng', 10, 0)).toHaveLength(2)
	})

	it('rejects without changing published content', async () => {
		const c = setup()
		const submitted = await submitTranslationEdit(c.store, { translationId: 't-eng', content: 'rejected text', baseVersion: 1, actor: member })
		const reviewed = await reviewProposal(c.store, { proposalId: submitted.proposalId!, decision: 'reject', actor: moderator })
		expect(reviewed.status).toBe('rejected')
		expect(await c.store.findTranslation('t-eng')).toMatchObject({ content: 'baseline', version: 1 })
	})

	it('marks a stale proposal as conflict instead of overwriting newer content', async () => {
		const c = setup()
		const submitted = await submitTranslationEdit(c.store, { translationId: 't-eng', content: 'member text', baseVersion: 1, actor: member })
		await submitTranslationEdit(c.store, { translationId: 't-eng', content: 'trusted text', baseVersion: 1, actor: moderator })
		const reviewed = await reviewProposal(c.store, { proposalId: submitted.proposalId!, decision: 'approve', actor: moderator })
		expect(reviewed.status).toBe('conflict')
		expect(await c.store.findTranslation('t-eng')).toMatchObject({ content: 'trusted text', version: 2 })
	})

	it('lets only the author withdraw and refuses a second review', async () => {
		const c = setup()
		const submitted = await submitTranslationEdit(c.store, { translationId: 't-eng', content: 'member text', baseVersion: 1, actor: member })
		await expect(withdrawProposal(c.store, submitted.proposalId!, moderator)).rejects.toMatchObject({ status: 403 })
		expect((await withdrawProposal(c.store, submitted.proposalId!, member)).status).toBe('withdrawn')
		await expect(reviewProposal(c.store, { proposalId: submitted.proposalId!, decision: 'approve', actor: moderator }))
			.rejects.toMatchObject({ status: 409, code: 'ALREADY_REVIEWED' })
	})

	it('scopes the queue by translation, section and page', async () => {
		const c = setup()
		c.sql.exec(`INSERT INTO wiki_pages (id, entity_type, entity_id, slug) VALUES ('page2', 'card', 'Other', 'card:Other');
			INSERT INTO wiki_sections (id, page_id, section_key) VALUES ('s2', 'page2', 'overview');
			INSERT INTO wiki_section_translations (id, section_id, locale, title, content, status, version)
				VALUES ('t2-eng', 's2', 'eng', 'Overview', 'other', 'published', 1);`)
		await submitTranslationEdit(c.store, { translationId: 't-eng', content: 'english draft', baseVersion: 1, actor: member })
		await submitTranslationEdit(c.store, { translationId: 't-zhs', content: '中文草稿', baseVersion: 1, actor: member })
		await submitTranslationEdit(c.store, { translationId: 't2-eng', content: 'other draft', baseVersion: 1, actor: member })
		expect(await listProposals(c.store, { translationId: 't-zhs' })).toHaveLength(1)
		expect(await listProposals(c.store, { sectionId: 's2' })).toHaveLength(1)
		expect(await listProposals(c.store, { pageId: 'page' })).toHaveLength(2)
		expect(await listProposals(c.store, { translationId: 't-eng', pageId: 'page2' })).toEqual([])
	})
})

describe('history and rollback', () => {
	it('lists history and diffs per translation', async () => {
		const c = setup()
		await submitTranslationEdit(c.store, { translationId: 't-eng', content: 'baseline\nsecond line', baseVersion: 1, actor: moderator })
		const history = await listTranslationHistory(c.store, 't-eng')
		expect(history.map((revision) => revision.revisionNo)).toEqual([2, 1])
		expect(history[0]).toMatchObject({ locale: 'eng', translationId: 't-eng' })
		const diff = await getRevisionDiff(c.store, 't-eng', history[0].id)
		expect(diff?.parentContent).toBe('baseline')
		expect(diff?.diff.additions).toBe(1)
		expect(await getRevisionDiff(c.store, 't-zhs', history[0].id)).toBeNull()
		expect(await listTranslationHistory(c.store, 't-zhs')).toHaveLength(1)
	})

	it('rolls back by publishing a new revision and never deletes history', async () => {
		const c = setup()
		const first = (await listTranslationHistory(c.store, 't-eng'))[0]
		await submitTranslationEdit(c.store, { translationId: 't-eng', content: 'changed', baseVersion: 1, actor: moderator })
		const result = await revertToRevision(c.store, { translationId: 't-eng', revisionId: first.id, baseVersion: 2, actor: moderator })
		expect(result).toMatchObject({ kind: 'published', version: 3 })
		expect(await c.store.findTranslation('t-eng')).toMatchObject({ content: 'baseline', version: 3 })
		expect(await c.store.listRevisions('t-eng', 10, 0)).toHaveLength(3)
	})

	it('refuses a stale rollback and a rollback to identical content', async () => {
		const c = setup()
		const first = (await listTranslationHistory(c.store, 't-eng'))[0]
		await expect(revertToRevision(c.store, { translationId: 't-eng', revisionId: first.id, baseVersion: 1, actor: moderator }))
			.rejects.toMatchObject({ status: 400, code: 'NO_CHANGES' })
		await submitTranslationEdit(c.store, { translationId: 't-eng', content: 'changed', baseVersion: 1, actor: moderator })
		await expect(revertToRevision(c.store, { translationId: 't-eng', revisionId: first.id, baseVersion: 1, actor: moderator }))
			.rejects.toMatchObject({ status: 409, code: 'VERSION_CONFLICT' })
		expect(await c.store.findTranslation('t-eng')).toMatchObject({ content: 'changed', version: 2 })
	})

	it('refuses to roll back a revision from another translation', async () => {
		const c = setup()
		const english = (await listTranslationHistory(c.store, 't-eng'))[0]
		await expect(revertToRevision(c.store, { translationId: 't-zhs', revisionId: english.id, baseVersion: 1, actor: moderator }))
			.rejects.toMatchObject({ status: 404 })
	})

	it('requires the revert permission', async () => {
		const c = setup()
		const first = (await listTranslationHistory(c.store, 't-eng'))[0]
		await expect(revertToRevision(c.store, { translationId: 't-eng', revisionId: first.id, baseVersion: 1, actor: member }))
			.rejects.toMatchObject({ status: 403 })
		expect(await c.store.findTranslation('t-eng')).toMatchObject({ version: 1 })
	})
})
