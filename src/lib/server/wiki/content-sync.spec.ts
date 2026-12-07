import { afterEach, describe, expect, it } from 'vitest'
import { scanWikiContent, hashContent } from '../../../../scripts/wiki/scan.mjs'
import { seedWikiContent } from '../../../../scripts/wiki/seed.mjs'
import { syncWikiContent } from '../../../../scripts/wiki/sync.mjs'
import { exportWikiContent } from '../../../../scripts/wiki/export.mjs'
import { sqliteDb } from './testing/sqlite-db'
import { createWikiEditStore } from './collaboration-repository'
import { submitTranslationEdit } from './edit-service'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const admin = { userId: 'u-admin', username: 'Admin', role: 'admin', status: 'active' } as const
const connections: ReturnType<typeof sqliteDb>[] = []
afterEach(() => { for (const c of connections.splice(0)) c.close() })

function setup() {
	const c = sqliteDb()
	connections.push(c)
	c.sql.exec(`INSERT INTO users (id, auth_subject, username, email, role) VALUES ('u-admin', 'admin', 'Admin', 'admin@qq.com', 'admin')`)
	return { ...c, store: createWikiEditStore(c.db) }
}

function bashFile(locale: 'eng' | 'zhs', content: string) {
	return {
		kind: 'cards', modId: 'sts2', entityType: 'card', entityId: 'Bash', pageSlug: null, locale,
		sectionKey: 'overview', title: 'Overview', sortOrder: 0, headingLevel: 2, contentType: 'markdown',
		sourcePath: `content/wiki/cards/bash/${locale}/overview.md`, contentHash: hashContent(content), content
	}
}

describe('content/wiki scanner', () => {
	it('reads the repository content with per-locale files and no errors', () => {
		const scan = scanWikiContent()
		expect(scan.errors).toEqual([])
		const bash = scan.files.filter((file) => file.sourcePath.startsWith('content/wiki/cards/bash/'))
		expect(bash).toHaveLength(14)
		expect(new Set(bash.map((file) => file.locale))).toEqual(new Set(['eng', 'zhs']))
		const zhOverview = bash.find((file) => file.locale === 'zhs' && file.sectionKey === 'overview')?.content ?? ''
		const enOverview = bash.find((file) => file.locale === 'eng' && file.sectionKey === 'overview')?.content ?? ''
		expect(zhOverview).toContain('[[sts2:Card:Bash]]')
		expect(zhOverview).not.toBe(enOverview)
		expect(scan.files.find((file) => file.sourcePath === 'content/wiki/powers/VulnerablePower/eng/document.json')?.contentType)
			.toBe('structured')
	})
})

describe('seed', () => {
	it('creates pages, sections and both language versions exactly once', async () => {
		const c = setup()
		const scan = { files: [bashFile('eng', 'English overview'), bashFile('zhs', '中文概述')], errors: [] }
		const first = await seedWikiContent(c.db, scan)
		expect(first.plan.map((row) => row.case)).toEqual(['NEW', 'NEW'])
		expect(c.sql.prepare('SELECT COUNT(*) AS n FROM wiki_section_translations').get()?.n).toBe(2)
		expect(c.sql.prepare('SELECT COUNT(*) AS n FROM wiki_revisions').get()?.n).toBe(2)
		expect(c.sql.prepare('SELECT COUNT(*) AS n FROM wiki_section_sources').get()?.n).toBe(2)

		const second = await seedWikiContent(c.db, scan)
		expect(second.plan.map((row) => row.case)).toEqual(['SKIP', 'SKIP'])
		expect(c.sql.prepare('SELECT COUNT(*) AS n FROM wiki_section_translations').get()?.n).toBe(2)
		expect(c.sql.prepare('SELECT COUNT(*) AS n FROM wiki_revisions').get()?.n).toBe(2)
	})

	it('never overwrites a community edit on re-seed', async () => {
		const c = setup()
		const scan = { files: [bashFile('eng', 'English overview')], errors: [] }
		await seedWikiContent(c.db, scan)
		const translation = c.sql.prepare("SELECT id FROM wiki_section_translations WHERE locale='eng'").get() as { id: string }
		await submitTranslationEdit(c.store, { translationId: translation.id, content: 'community text', baseVersion: 1, actor: admin })
		await seedWikiContent(c.db, scan)
		expect(await c.store.findTranslation(translation.id)).toMatchObject({ content: 'community text', version: 2 })
	})
})

describe('source sync', () => {
	it('publishes upstream changes only while the community has not edited', async () => {
		const c = setup()
		await seedWikiContent(c.db, { files: [bashFile('eng', 'v1')], errors: [] })
		const result = await syncWikiContent(c.db, { files: [bashFile('eng', 'v2')], errors: [] })
		expect(result.plan.map((row) => row.case)).toEqual(['A'])
		const translation = c.sql.prepare("SELECT id, content, version FROM wiki_section_translations WHERE locale='eng'").get() as { id: string; content: string; version: number }
		expect(translation).toMatchObject({ content: 'v2', version: 2 })
		expect(c.sql.prepare("SELECT source_hash FROM wiki_section_sources").get()?.source_hash).toBe(hashContent('v2'))
	})

	it('creates a conflict proposal instead of overwriting community content', async () => {
		const c = setup()
		await seedWikiContent(c.db, { files: [bashFile('eng', 'v1')], errors: [] })
		const translation = c.sql.prepare("SELECT id FROM wiki_section_translations WHERE locale='eng'").get() as { id: string }
		await submitTranslationEdit(c.store, { translationId: translation.id, content: 'community text', baseVersion: 1, actor: admin })
		const result = await syncWikiContent(c.db, { files: [bashFile('eng', 'v2')], errors: [] })
		expect(result.plan.map((row) => row.case)).toEqual(['C'])
		expect(await c.store.findTranslation(translation.id)).toMatchObject({ content: 'community text', version: 2 })
		const update = c.sql.prepare('SELECT status, incoming_content FROM wiki_source_updates').get() as { status: string; incoming_content: string }
		expect(update).toMatchObject({ status: 'conflict', incoming_content: 'v2' })
	})

	it('creates missing translations and marks removed files as deleted', async () => {
		const c = setup()
		await seedWikiContent(c.db, { files: [bashFile('eng', 'v1')], errors: [] })
		const result = await syncWikiContent(c.db, { files: [bashFile('zhs', '中文 v1')], errors: [] })
		expect(result.plan.map((row) => row.case).sort()).toEqual(['E', 'NEW'])
		expect(c.sql.prepare("SELECT source_status FROM wiki_section_sources WHERE source_path LIKE '%eng%'").get()?.source_status).toBe('deleted')
		expect(c.sql.prepare("SELECT COUNT(*) AS n FROM wiki_section_translations WHERE locale='zhs'").get()?.n).toBe(1)
	})

	it('reports the plan without writing in dry-run mode', async () => {
		const c = setup()
		await seedWikiContent(c.db, { files: [bashFile('eng', 'v1')], errors: [] })
		const result = await syncWikiContent(c.db, { files: [bashFile('eng', 'v2')], errors: [] }, { dryRun: true })
		expect(result.plan.map((row) => row.case)).toEqual(['A'])
		expect(c.sql.prepare("SELECT content FROM wiki_section_translations WHERE locale='eng'").get()?.content).toBe('v1')
	})
})

describe('export', () => {
	it('writes a mirror that can be seeded again without duplicates', async () => {
		const c = setup()
		await seedWikiContent(c.db, { files: [bashFile('eng', 'English overview'), bashFile('zhs', '中文概述')], errors: [] })
		const root = mkdtempSync(path.join(tmpdir(), 'wiki-export-'))
		try {
			const result = await exportWikiContent(c.db, root)
			expect(result.written.sort()).toEqual([
				'content/wiki/cards/Bash/eng/overview.md',
				'content/wiki/cards/Bash/zhs/overview.md'
			])
			expect(readFileSync(path.join(root, 'content/wiki/cards/Bash/zhs/overview.md'), 'utf8')).toBe('中文概述')
			const meta = JSON.parse(readFileSync(path.join(root, 'content/wiki/cards/Bash/eng/sections.json'), 'utf8'))
			expect(meta.overview).toMatchObject({ title: 'Overview', contentType: 'markdown' })
		} finally {
			rmSync(root, { recursive: true, force: true })
		}
	})
})
