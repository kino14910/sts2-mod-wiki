<script lang="ts">
	import { refreshAll } from '$app/navigation'
	import { WikiModerationPanel, WikiSectionPanel } from '#lib/features/wiki-articles'
	import type { PageProps } from './$types'

	let { data }: PageProps = $props()

	let title = $derived(data.wikiMeta.slug.split('/').join(' / '))
	const refresh = () => void refreshAll()
</script>

<svelte:head>
	<title>{title} · Mod Wiki</title>
</svelte:head>

<div class="py-8">
	<nav class="mb-4 text-[0.82rem] opacity-70" aria-label="breadcrumb">
		<a class="text-link" href="/cards">Home</a>
		<span> / </span>
		<span>{data.wikiMeta.modId}</span>
		<span> / </span>
		<span>{title}</span>
	</nav>

	<h1 class="text-2xl font-semibold text-gold">{title}</h1>
	<p class="mt-2 text-[0.82rem] opacity-70">
		{data.wikiMeta.key} · {data.wikiMeta.sectionCount} sections · source: {data.wikiMeta.source}
	</p>

	{#each data.wikiSections as section (section.key)}
		<section class="mt-8 rounded-md border border-white/10 bg-white/5 p-5">
			<header class="mb-3 flex flex-wrap items-baseline justify-between gap-2 border-b border-white/10 pb-2">
				<h2 class="text-lg font-semibold">{section.translation?.title || section.key}</h2>
				<span class="text-[0.78rem] opacity-60">
					{section.translation ? `v${section.translation.version} · ${section.translation.locale} · ${section.translation.sourceType ?? 'unknown'}` : 'missing'}
				</span>
			</header>
			<WikiSectionPanel {section} viewer={data.viewer} onChanged={refresh} />
		</section>
	{/each}

	<WikiModerationPanel viewer={data.viewer} onChanged={refresh} />
</div>
