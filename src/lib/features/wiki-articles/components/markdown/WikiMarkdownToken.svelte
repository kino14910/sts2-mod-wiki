<script lang="ts">
	import { getWikiLocale } from '#lib/wiki-locale'
	import { WikiEntity, WikiTokenLink } from '#lib/features/wiki-renderer'
	import { findEntityByName } from '#lib/data/entity-name-index'
	import { relicImage } from '#lib/data/relic-wiki'
	import { wikiTerm } from '#lib/data/power-wiki'

	let {
		tokenKey = '',
		raw = '',
		locale
	}: { tokenKey?: string; raw?: string; locale?: string } = $props()

	let activeLocale = $derived(locale ?? getWikiLocale())
	let entity = $derived(tokenKey ? findEntityByName(tokenKey, activeLocale) : null)
	let term = $derived(tokenKey ? wikiTerm(tokenKey) : undefined)
</script>

{#if entity}<WikiEntity ref={entity.ref} text={entity.name} locale={activeLocale} />{:else if term}<WikiTokenLink
	label={term.name}
	icon={relicImage(term.icon)}
	href=""
	tooltip={term.tooltip}
	/>{:else}{raw}{/if}
