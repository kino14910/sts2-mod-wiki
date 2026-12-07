<script lang="ts">
	import { WikiToc } from '#lib/features/wiki-content'
	import { m } from '#lib/paraglide/messages'
	import { articleToc, type ArticleView } from '#lib/wiki-article'
	import type { WikiViewer } from '#lib/wiki-collaboration'
	import WikiSection from './WikiSection.svelte'
	import WikiSectionContent from './WikiSectionContent.svelte'

	let { article, viewer, onChanged, commentsAnchor = false }: { article: ArticleView; viewer: WikiViewer; onChanged: () => void | Promise<void>; commentsAnchor?: boolean } = $props()
	let canEdit = $derived(viewer.session?.status === 'active' && viewer.permissions.includes('wiki:proposal:create'))
	// A section without a translation in this locale is only surfaced to editors.
	let sections = $derived(article.sections.filter((section) => section.published !== null || (canEdit && section.sectionId !== null)))
	let overview = $derived(article.overview && (article.overview.published !== null || (canEdit && article.overview.sectionId !== null)) ? article.overview : null)
	let toc = $derived.by(() => {
		const items = articleToc(sections)
		return commentsAnchor
			? [...items, { id: 'Comments', label: m.comments_title(), depth: 0, number: String(sections.filter((section) => section.level === 2).length + 1) }]
			: items
	})
</script>

<div lang={article.lang}>
	{#if overview}
		<WikiSection section={overview} {viewer} context={article.context} {onChanged} heading={false} />
	{:else}<WikiSectionContent blocks={article.intro} context={article.context} />{/if}
	{#if sections.length}
		<div class="my-4"><WikiToc items={toc} collapsible /></div>
	{/if}
	{#each sections as section (section.sectionId ?? section.key)}
		<WikiSection {section} {viewer} context={article.context} {onChanged} />
	{/each}
</div>
