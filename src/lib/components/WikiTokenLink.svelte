<script lang="ts">
	import { page as appPage } from '$app/state'
	import Trigger from '#lib/components/Trigger.svelte'
	import { isSelfLink } from '#lib/data/wiki-links'

	let {
		label,
		icon = '',
		href = '',
		tooltip = ''
	}: { label: string; icon?: string; href?: string; tooltip?: string } = $props()

	let pathname = $derived(appPage.url.pathname)
	let self = $derived(isSelfLink(pathname, href))
</script>

{#snippet content()}{#if icon}<img
			class="wiki-inline-icon inline h-[1.35em] w-auto mx-[0.08em] align-[-0.32em] filter-[drop-shadow(0_0_1px_black)]"
			src={icon}
			alt=""
		/>{/if}{label}{/snippet}

<Trigger
	{href}
	current={self}
	tipHtml={tooltip}
	linkClass="wiki-inline-link text-[#85d2e4] whitespace-nowrap hover:underline [text-underline-thickness:1px] underline-offset-2"
	termClass="wiki-inline-link wiki-inline-link--plain whitespace-nowrap font-semibold text-ink"
	children={content}
/>
