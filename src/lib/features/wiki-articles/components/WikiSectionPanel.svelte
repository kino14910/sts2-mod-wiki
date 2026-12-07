<script lang="ts">
	import { articleBlocks, type ArticleSection, type SectionView } from '#lib/wiki-article'
	import type { WikiViewer } from '#lib/wiki-collaboration'
	import WikiSection from './WikiSection.svelte'
	let { section, viewer, onChanged }: {
		section: SectionView; viewer: WikiViewer; onChanged: () => void | Promise<void>
	} = $props()
	let articleSection = $derived<ArticleSection>({
		key: section.key,
		id: `section-${section.key}`,
		title: section.translation?.title || section.key,
		level: section.headingLevel === 3 || section.headingLevel === 4 ? section.headingLevel : 2,
		blocks: section.translation ? articleBlocks(section.translation.content, section.contentType) : [],
		sectionId: section.sectionId,
		availableLocales: section.availableLocales,
		pendingProposals: section.pendingProposals,
		published: section.translation
			? {
					key: section.key,
					sectionId: section.sectionId,
					translationId: section.translation.id,
					locale: section.translation.locale,
					contentType: section.contentType,
					title: section.translation.title,
					content: section.translation.content,
					status: section.translation.status,
					version: section.translation.version,
					sortOrder: section.sortOrder,
					revisionId: section.translation.revisionId,
					availableLocales: section.availableLocales,
					pendingProposals: section.pendingProposals
				}
			: null
	})
</script>

<WikiSection section={articleSection} {viewer} {onChanged} heading={false} />
