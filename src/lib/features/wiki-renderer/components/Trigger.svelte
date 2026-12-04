<script lang="ts">
	import type { Snippet } from 'svelte'
	import HoverTooltip from '#lib/components/tooltip/HoverTooltip.svelte'
	import { useHoverTooltip } from '#lib/components/tooltip/useHoverTooltip.svelte'

	/**
	 * 统一的关键词 / 卡牌 / 遗物 / 能力触发器。
	 *
	 * 有链接就渲染 `<a>`，没有（或指向当前页）就渲染 `<span role="note">`；
	 * 两种形态共用同一套悬浮逻辑与浮层，差别只在标签名和类名。
	 */
	let {
		href = null,
		current = false,
		tipHtml = '',
		tipContent = undefined,
		linkClass = '',
		termClass = '',
		children
	}: {
		href?: string | null
		current?: boolean
		tipHtml?: string
		tipContent?: Snippet
		linkClass?: string
		termClass?: string
		children: Snippet
	} = $props()

	let hasTip = $derived(!!tipHtml || !!tipContent)
	const hover = useHoverTooltip(() => hasTip)
</script>

{#if href && !current}
	<a
		class={linkClass}
		{href}
		{@attach hover.registerTrigger}
		onmouseenter={hover.enter}
		onmousemove={hover.move}
		onmouseleave={hover.leave}
		onfocus={hover.focus}
		onblur={hover.leave}
		ontouchstart={hover.touch}>{@render children()}</a
	>
{:else}
	<!-- svelte-ignore a11y_no_noninteractive_tabindex (A tooltip-only term must be reachable by keyboard.) -->
	<span
		class={termClass}
		role={hasTip ? 'note' : undefined}
		tabindex={hasTip ? 0 : undefined}
		aria-current={current ? 'page' : undefined}
		{@attach hover.registerTrigger}
		onmouseenter={hover.enter}
		onmousemove={hover.move}
		onmouseleave={hover.leave}
		onfocus={hover.focus}
		onblur={hover.leave}
		ontouchstart={hover.touch}>{@render children()}</span
	>
{/if}

<HoverTooltip
	show={hover.visible}
	x={hover.x}
	y={hover.y}
	registerTip={hover.registerTip}
	html={tipHtml}
	content={tipContent}
/>
