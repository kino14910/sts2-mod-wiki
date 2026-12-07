import { afterEach, describe, expect, it } from 'vitest'
import { createWikiEditStore } from './collaboration-repository'
import { sqliteDb, seedSection } from './testing/sqlite-db'

const connections: ReturnType<typeof sqliteDb>[] = []
afterEach(() => { for (const c of connections.splice(0)) c.close() })
function setup() { const c = sqliteDb(); connections.push(c); seedSection(c.sql); return { ...c, store: createWikiEditStore(c.db) } }

const publishInput = (overrides: Partial<Parameters<ReturnType<typeof createWikiEditStore>['publish']>[0]> = {}) => ({
	revisionId: 'r-new',
	translationId: 't-eng',
	revisionNo: 2,
	parentRevisionId: 'r-eng',
	title: 'Overview',
	content: 'published content',
	summary: 'edit',
	editorId: 'u-admin',
	sourceType: 'community' as const,
	sourceReference: null,
	expectedVersion: 1,
	createdAt: '2026-01-02T00:00:00.000Z',
	...overrides
})

describe('wiki edit store', () => {
	it('publishes a revision, links it and bumps the translation version', async () => {
		const c = setup()
		const result = await c.store.publish(publishInput())
		expect(result).toEqual({ published: true, version: 2, conflict: false })
		const translation = await c.store.findTranslation('t-eng')
		expect(translation).toMatchObject({ content: 'published content', version: 2, currentRevisionId: 'r-new', status: 'published' })
		expect(await c.store.maxRevisionNo('t-eng')).toBe(2)
		expect(await c.store.maxRevisionNo('t-zhs')).toBe(1)
	})

	it('writes nothing when the expected version no longer matches', async () => {
		const c = setup()
		const result = await c.store.publish(publishInput({ expectedVersion: 5 }))
		expect(result).toEqual({ published: false, version: 5, conflict: true })
		expect(c.sql.prepare('SELECT COUNT(*) AS n FROM wiki_revisions').get()?.n).toBe(2)
		expect(await c.store.findTranslation('t-eng')).toMatchObject({ version: 1, currentRevisionId: 'r-eng' })
		expect(c.sql.prepare("SELECT COUNT(*) AS n FROM wiki_audit_logs WHERE action='wiki.translation.publish'").get()?.n).toBe(0)
	})

	it('writes nothing when the parent revision is not the current head', async () => {
		const c = setup()
		const result = await c.store.publish(publishInput({ parentRevisionId: null }))
		expect(result.published).toBe(false)
		expect(c.sql.prepare('SELECT COUNT(*) AS n FROM wiki_revisions').get()?.n).toBe(2)
	})

	it('guards proposal insertion with the base version and head revision', async () => {
		const c = setup()
		await expect(c.store.insertProposal({
			id: 'p-stale', translationId: 't-eng', baseRevisionId: 'r-eng', baseVersion: 9,
			proposedTitle: 'Overview', proposedContent: 'draft', summary: '', submittedBy: 'u-member', createdAt: '2026-01-02T00:00:00.000Z'
		})).rejects.toMatchObject({ status: 409, code: 'VERSION_CONFLICT' })
		await c.store.insertProposal({
			id: 'p-ok', translationId: 't-eng', baseRevisionId: 'r-eng', baseVersion: 1,
			proposedTitle: 'Overview', proposedContent: 'draft', summary: '', submittedBy: 'u-member', createdAt: '2026-01-02T00:00:00.000Z'
		})
		const [proposal] = await c.store.listProposals({ translationId: 't-eng', limit: 10, offset: 0 })
		expect(proposal).toMatchObject({ id: 'p-ok', locale: 'eng', sectionId: 's1', sectionKey: 'overview', currentContent: 'baseline' })
		expect(c.sql.prepare("SELECT COUNT(*) AS n FROM wiki_audit_logs WHERE action='wiki.proposal.create'").get()?.n).toBe(1)
	})

	it('approves the proposal in the same transaction as the publication', async () => {
		const c = setup()
		await c.store.insertProposal({
			id: 'p-1', translationId: 't-eng', baseRevisionId: 'r-eng', baseVersion: 1,
			proposedTitle: 'Overview', proposedContent: 'approved', summary: '', submittedBy: 'u-member', createdAt: '2026-01-02T00:00:00.000Z'
		})
		const result = await c.store.publish(publishInput({ proposalId: 'p-1', content: 'approved', actorId: 'u-mod', reviewNote: 'ok' }))
		expect(result.published).toBe(true)
		const proposal = await c.store.findProposal('p-1')
		expect(proposal).toMatchObject({ status: 'approved', reviewedBy: 'u-mod', reviewNote: 'ok', publishedRevisionId: 'r-new' })
	})

	it('reads revision history with editor names and locale', async () => {
		const c = setup()
		await c.store.publish(publishInput({ editorId: 'u-member' }))
		const revisions = await c.store.listRevisions('t-eng', 10, 0)
		expect(revisions.map((revision) => revision.revisionNo)).toEqual([2, 1])
		expect(revisions[0]).toMatchObject({ locale: 'eng', editorName: 'Member', title: 'Overview' })
		expect(await c.store.findRevision('missing')).toBeNull()
	})
})
