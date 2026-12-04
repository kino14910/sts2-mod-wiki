<script lang="ts">
	import { getLocale } from '#lib/paraglide/runtime'
	import WikiEntity from '#lib/components/WikiEntity.svelte'
	import WikiTokenLink from '#lib/components/WikiTokenLink.svelte'
	import { findGameEntity, type ScopedEntityRef } from '#lib/data/entities'
	import { findEntityByName } from '#lib/data/entity-name-index'
	import { relicImage } from '#lib/data/relic-wiki'
	import type { ArticleContent } from '#lib/wiki-article'

	let {
		tokenKey = '',
		raw = '',
		context
	}: { tokenKey?: string; raw?: string; context?: ArticleContent['context'] } = $props()

	let token = $derived(context?.tokens?.[tokenKey])
	let tooltip = $derived(token?.tooltip ? (context?.tooltips?.[token.tooltip] ?? '') : '')

	/** token 自带的 href 已经指明了实体类型，优先按它反查，避免同名实体串类。 */
	function refFromHref(href: string | undefined): ScopedEntityRef | null {
		const match = href?.match(/^\/(cards|relic|power)\/([^/?#]+)/)
		if (!match) return null
		const type = match[1] === 'cards' ? 'card' : (match[1] as 'relic' | 'power')
		return { type, id: decodeURIComponent(match[2]) }
	}

	/**
	 * 旧版 `[[Name]]` token 没有 tooltip 数据（`context.tooltips` 为空），历史种子与
	 * 社区修订里大量存在。这里回退到实体索引，让这些 token 也能弹出和 `[[sts2:Type:Id]]`
	 * 一致的悬浮提示，而不是退化成无提示的纯链接。
	 */
	let entityRef = $derived.by<ScopedEntityRef | null>(() => {
		if (tooltip || !token) return null
		const fromHref = refFromHref(token.href)
		if (fromHref && findGameEntity(fromHref)) return fromHref
		return findEntityByName(tokenKey, getLocale())?.ref ?? null
	})
</script>

{#if entityRef}<WikiEntity ref={entityRef} text={token?.text ?? tokenKey} />{:else if token}<WikiTokenLink
		label={token.text ?? tokenKey}
		icon={relicImage(token.icon)}
		href={token.href ?? ''}
		{tooltip}
	/>{:else}{raw}{/if}
