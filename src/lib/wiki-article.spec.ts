import { describe, expect, it } from 'vitest'
import { articleBlocks, articleMarkdown, articleToc, composeWikiArticle, type ArticleContent, type SectionView } from './wiki-article'

const original: ArticleContent = {
	intro: [{ kind: 'paragraph', text: 'Fallback intro' }],
	sections: [
		{ key: 'obtaining', id: 'Obtaining_Bash', title: 'Obtaining Bash', level: 2, blocks: [{ kind: 'paragraph', text: 'Starting deck' }] },
		{ key: 'interactions', id: 'Interactions', title: 'Interactions', level: 2, blocks: [] },
		{ key: 'synergies', id: 'Synergies', title: 'Synergies', level: 3, blocks: [] },
		{ key: 'relics', id: 'Relics', title: 'Relics', level: 4, blocks: [] },
		{ key: 'history', id: 'Update_History', title: 'Update History', level: 2, blocks: [] }
	]
}

function view(key: string, overrides: Partial<SectionView> = {}): SectionView {
	return {
		key,
		sectionId: `section-${key}`,
		contentType: 'markdown',
		sortOrder: 0,
		headingLevel: 2,
		translation: {
			id: `translation-${key}`,
			locale: 'eng',
			title: `${key} title`,
			content: `Published ${key}`,
			status: 'published',
			version: 3,
			revisionId: `revision-${key}`
		},
		availableLocales: ['eng'],
		pendingProposals: 0,
		...overrides
	}
}

describe('article composition', () => {
	it('renders the translation of the requested locale', () => {
		const article = composeWikiArticle(original, [view('synergies')])
		expect(article.sections.find((section) => section.key === 'synergies')).toMatchObject({
			id: 'Synergies',
			title: 'synergies title',
			blocks: [{ kind: 'paragraph', text: 'Published synergies' }],
			published: { version: 3, translationId: 'translation-synergies' }
		})
	})

	it('never falls back to another language when the translation is missing', () => {
		const article = composeWikiArticle(original, [view('obtaining', { translation: null, availableLocales: ['zhs'] })])
		const section = article.sections[0]
		expect(section.published).toBeNull()
		expect(section.blocks).toEqual([])
		expect(section.sectionId).toBe('section-obtaining')
		expect(section.availableLocales).toEqual(['zhs'])
	})

	it('keeps an intentionally blank published translation blank', () => {
		const article = composeWikiArticle(original, [
			view('obtaining', {
				translation: { id: 't', locale: 'eng', title: '', content: '', status: 'published', version: 2, revisionId: 'r' }
			})
		])
		expect(article.sections[0].blocks).toEqual([])
		expect(article.sections[0].title).toBe('Obtaining Bash')
	})

	it('exposes the overview section with its identity and locale availability', () => {
		const article = composeWikiArticle(original, [view('overview', { availableLocales: ['eng', 'zhs'], pendingProposals: 2 })])
		expect(article.overview?.sectionId).toBe('section-overview')
		expect(article.overview?.published?.content).toBe('Published overview')
		expect(article.overview?.availableLocales).toEqual(['eng', 'zhs'])
		expect(article.overview?.pendingProposals).toBe(2)
		expect(article.intro).toEqual([{ kind: 'paragraph', text: 'Published overview' }])
	})

	it('maps alias keys without creating duplicate headings', () => {
		const article = composeWikiArticle(original, [view('overview'), view('update-history', { sortOrder: 9 })])
		expect(article.sections.filter((section) => section.id === 'Update_History')).toHaveLength(1)
		expect(article.sections.at(-1)?.published?.content).toBe('Published update-history')
	})

	it('hides language names without mutating the source sections', () => {
		const count = original.sections.length
		const article = composeWikiArticle(
			{ ...original, sections: [...original.sections, { key: 'names-in-other-languages', id: 'Names', title: 'Names', level: 2, blocks: [] }] },
			[view('names-in-other-languages')]
		)
		expect(article.sections.some((section) => section.key === 'names-in-other-languages')).toBe(false)
		expect(original.sections).toHaveLength(count)
	})

	it('appends database-only sections in persisted sort order', () => {
		const article = composeWikiArticle(original, [view('strategy', { sortOrder: 20 }), view('mechanics', { sortOrder: 10 })])
		expect(article.sections.slice(-2).map((section) => section.key)).toEqual(['mechanics', 'strategy'])
	})

	it('derives continuous heading numbers', () => {
		expect(articleToc(composeWikiArticle(original, []).sections).map((item) => item.number)).toEqual(['1', '2', '2.1', '2.1.1', '3'])
	})
})

describe('persisted content rendering boundary', () => {
	it('round-trips nested lists, headings, escaped pipes and multiline history cells', () => {
		const blocks: Parameters<typeof articleMarkdown>[0] = [
			{ kind: 'heading', level: 3, text: 'Editorial context' },
			{ kind: 'list', items: [{ text: 'Parent', children: [{ text: 'First child' }, { text: 'Second child', children: [{ text: 'Grandchild' }] }] }, { text: 'Sibling' }] },
			{ kind: 'paragraph', text: 'Paragraph after the list.' },
			{ kind: 'table', table: { columns: ['Path', 'Changes'], rows: [[{ text: 'C:\\cards | wiki' }, { lines: ['First change', 'Second change'] }]] } }
		]
		expect(articleBlocks(articleMarkdown(blocks))).toEqual(blocks)
	})

	it('renders markdown update-history tables', () => {
		expect(articleBlocks('| Version | Changes |\n| --- | --- |\n| V1 | Added Bash |')).toEqual([
			{ kind: 'table', table: { columns: ['Version', 'Changes'], rows: [[{ text: 'V1' }, { text: 'Added Bash' }]] } }
		])
	})

	it('renders table revisions and removes executable links', () => {
		const blocks = articleBlocks(JSON.stringify({ columns: ['Change'], rows: [[{ text: 'Safe text', href: 'javascript:alert(1)' }], [{ text: 'Reference', href: 'https://example.com' }]] }), 'table')
		expect(blocks).toMatchObject([{ kind: 'table', table: { columns: ['Change'], rows: [[{ text: 'Safe text', href: undefined }], [{ href: 'https://example.com' }]] } }])
	})

	it('keeps nested lists in structured editorial sections', () => {
		const blocks = articleBlocks(JSON.stringify({ blocks: [{ kind: 'list', items: [{ text: 'Vulnerable', children: [{ text: 'Bully' }] }] }] }), 'structured')
		expect(blocks).toEqual([{ kind: 'list', items: [{ text: 'Vulnerable', children: [{ text: 'Bully', children: [] }] }] }])
	})
})
