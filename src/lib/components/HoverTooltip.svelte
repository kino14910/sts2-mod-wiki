<script lang="ts">
	import type { Snippet } from 'svelte'
	import { portal } from '#lib/components/tooltip/portal'

	let {
		show = false,
		html = '',
		x = 0,
		y = 0,
		registerTip,
		content
	}: {
		show?: boolean
		html?: string
		x?: number
		y?: number
		registerTip?: (node: HTMLElement) => void | (() => void)
		content?: Snippet
	} = $props()

	const attach = $derived(registerTip ?? (() => {}))
</script>

<!-- 挂到 body：祖先的 contain / transform / overflow 会破坏 fixed 定位与层级 -->
{#if show}
	<div
		class="custom-tooltip"
		{@attach portal}
		{@attach attach}
		style:left="{x}px"
		style:top="{y}px"
		role="tooltip"
	>
		{#if content}{@render content()}{:else}{@html html}{/if}
	</div>
{/if}
