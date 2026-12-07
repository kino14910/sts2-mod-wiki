import { afterEach, describe, expect, it } from 'vitest'
import { sqliteDb, seedSection } from './testing/sqlite-db'
import { createWikiEditStore } from './collaboration-repository'
import { publishRevision } from './publish-service'
import { submitTranslationEdit } from './edit-service'
import { reviewProposal } from './review-service'
import { revertToRevision } from './history-service'
import { resolveSourceUpdate } from './source-update-service'
import { ensureCardSections } from './card-initialization'

const connections: ReturnType<typeof sqliteDb>[] = []
const admin = { userId: 'u-admin', username: 'Admin', role: 'admin', status: 'active' } as const
const member = { userId: 'u-member', username: 'Member', role: 'user', status: 'active' } as const
function setup() { const c = sqliteDb(); connections.push(c); seedSection(c.sql); return { ...c, store: createWikiEditStore(c.db) } }
afterEach(() => { for (const c of connections.splice(0)) c.close() })
const publication = (content: string, version = 1, translationId = 't-eng') => ({
	translationId, expectedVersion: version, title: 'Overview', content, summary: '', editorId: admin.userId,
	sourceType: 'community' as const, sourceReference: null, actorId: admin.userId
})
async function proposal(c: ReturnType<typeof setup>, translationId = 't-eng') {
	return submitTranslationEdit(c.store, { translationId, baseVersion: 1, content: 'proposed', actor: member })
}
function source(c: ReturnType<typeof setup>) {
	c.sql.exec(`INSERT INTO wiki_section_sources (id, translation_id, source_path, source_hash, source_content) VALUES
		('source', 't-eng', 'content/wiki/cards/bash/eng/overview.md', 'h1', 'baseline');
		INSERT INTO wiki_source_updates (id, source_id, translation_id, base_content, current_content, incoming_content, base_hash, incoming_hash, incoming_mod_version, status)
		VALUES ('update', 'source', 't-eng', 'baseline', 'baseline', 'incoming', 'h1', 'h2', '2.0', 'conflict');`)
}

describe('collaboration integrity with real SQL', () => {
	it('does not store a proposal against a translation which changed during submission', async () => {
		const c = setup()
		c.state.beforeBatch = async () => { await publishRevision(c.store, publication('new community revision')) }
		await expect(proposal(c)).rejects.toMatchObject({ status: 409, code: 'VERSION_CONFLICT' })
		expect(c.sql.prepare('SELECT COUNT(*) AS n FROM wiki_edit_proposals').get()?.n).toBe(0)
		expect(c.sql.prepare('SELECT COUNT(*) AS n FROM wiki_revisions WHERE translation_id = ?').get('t-eng')?.n).toBe(2)
	})

	it('publishes at most one revision when two writers hold the same version', async () => {
		const c = setup()
		const results = await Promise.allSettled([
			publishRevision(c.store, publication('writer A')),
			publishRevision(c.store, publication('writer B'))
		])
		expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
		expect(c.sql.prepare('SELECT COUNT(*) AS n FROM wiki_revisions WHERE translation_id = ?').get('t-eng')?.n).toBe(2)
		const translation = await c.store.findTranslation('t-eng')
		expect(translation?.version).toBe(2)
		expect(['writer A', 'writer B']).toContain(translation?.content)
	})

	it('keeps a stale rollback from overwriting a revision published after the history page was read', async () => {
		const c = setup()
		await publishRevision(c.store, publication('first'))
		await publishRevision(c.store, publication('second', 2))
		await expect(revertToRevision(c.store, { translationId: 't-eng', revisionId: 'r-eng', baseVersion: 2, actor: admin }))
			.rejects.toMatchObject({ status: 409 })
		expect((await c.store.findTranslation('t-eng'))?.content).toBe('second')
		await revertToRevision(c.store, { translationId: 't-eng', revisionId: 'r-eng', baseVersion: 3, actor: admin })
		expect(await c.store.listRevisions('t-eng', 100, 0)).toHaveLength(4)
	})

	it('approves a proposal exactly once under concurrent review', async () => {
		const c = setup()
		const submitted = await proposal(c)
		const results = await Promise.allSettled([
			reviewProposal(c.store, { proposalId: submitted.proposalId!, decision: 'approve', actor: admin }),
			reviewProposal(c.store, { proposalId: submitted.proposalId!, decision: 'approve', actor: admin })
		])
		expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
		expect(c.sql.prepare('SELECT COUNT(*) AS n FROM wiki_revisions WHERE translation_id = ?').get('t-eng')?.n).toBe(2)
	})

	it('refuses to approve an upstream update whose baseline changed after review', async () => {
		const c = setup()
		source(c)
		await publishRevision(c.store, publication('community edit'))
		await expect(resolveSourceUpdate(c.db, { id: 'update', decision: 'approve', baseVersion: 1, actor: admin }))
			.rejects.toMatchObject({ status: 409 })
		expect(c.sql.prepare("SELECT status FROM wiki_source_updates WHERE id='update'").get()?.status).toBe('conflict')
		expect(c.sql.prepare("SELECT source_hash FROM wiki_section_sources WHERE id='source'").get()?.source_hash).toBe('h1')
	})

	it('creates the card section skeleton once and preserves existing sections', async () => {
		const c = setup()
		await publishRevision(c.store, publication('community intro'))
		await ensureCardSections(c.db, { id: 'Bash', mod: 'sts2' })
		await ensureCardSections(c.db, { id: 'Bash', mod: 'sts2' })
		expect((await c.store.findTranslation('t-eng'))?.content).toBe('community intro')
		expect(c.sql.prepare("SELECT COUNT(*) AS n FROM wiki_sections WHERE page_id='page'").get()?.n).toBe(7)
		expect(c.sql.prepare('PRAGMA foreign_key_check').all()).toEqual([])
	})

	it('keeps every locale version reachable and referentially intact after a full edit cycle', async () => {
		const c = setup()
		await submitTranslationEdit(c.store, { translationId: 't-eng', content: 'english', baseVersion: 1, actor: admin })
		await submitTranslationEdit(c.store, { translationId: 't-zhs', content: '中文', baseVersion: 1, actor: admin })
		expect(c.sql.prepare('SELECT COUNT(*) AS n FROM wiki_section_translations').get()?.n).toBe(2)
		expect(c.sql.prepare('PRAGMA foreign_key_check').all()).toEqual([])
		const orphanRevisions = c.sql.prepare(
			'SELECT COUNT(*) AS n FROM wiki_revisions r LEFT JOIN wiki_section_translations t ON t.id = r.translation_id WHERE t.id IS NULL'
		).get()?.n
		expect(orphanRevisions).toBe(0)
	})
})
