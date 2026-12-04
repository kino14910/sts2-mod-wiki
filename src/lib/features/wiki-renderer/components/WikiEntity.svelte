<script lang="ts">
	import type { Snippet } from "svelte";
	import { page } from "$app/state";
	import { entityHref } from "#lib/entities";
	import { findGameEntity, type ScopedEntityRef } from "#lib/data/entities";
	import { resolvePowerReference } from "#lib/data/power-references";
	import { getLocale } from "#lib/paraglide/runtime";
	import Trigger from "./Trigger.svelte";
	import EntityTooltip from "./EntityTooltip.svelte";
	import WikiIcon from "./WikiIcon.svelte";
	import { cardWikiHref, type WikiEntry } from "#lib/data/power-wiki";
	import { cardIcon, isSelfLink } from "#lib/data/wiki-links";
	import { resolveIconSrc } from "#lib/data/icon-registry";

	let {
		entry,
		ref,
		locale,
		text,
		href,
		tooltip,
		icon = "",
		iconSrc = "",
		iconKind = "power",
		iconLabel = "",
		showIcons = true,
		current: currentProp = undefined,
		linkClass = "wiki-card-link text-[#85d2e4] hover:underline [text-underline-thickness:1px] underline-offset-2",
		termClass = "wiki-card-link wiki-term",
		children,
	}: {
		entry?: WikiEntry;
		ref?: ScopedEntityRef;
		locale?: string;
		text?: string;
		/** 显式链接（含 null 表示自链接）优先；不传则由实体重新推导。 */
		href?: string | null;
		tooltip?: string;
		icon?: string;
		iconSrc?: string;
		iconKind?: "power" | "relic" | "card" | "potion";
		iconLabel?: string;
		showIcons?: boolean;
		/** 覆盖自链接判定；不传则按当前 URL 与 link 比较。 */
		current?: boolean;
		linkClass?: string;
		termClass?: string;
		children?: Snippet;
	} = $props();

	let resolved = $derived.by<WikiEntry | null>(() => {
		if (entry) return entry;
		if (!ref) return null;
		return resolvePowerReference(ref, locale ?? getLocale());
	});

	let label = $derived(text ?? resolved?.name ?? "");
	let tip = $derived(tooltip ?? resolved?.tooltip);

	let entityRef = $derived.by<ScopedEntityRef | null>(() => {
		if (ref) return ref;
		if (
			resolved &&
			resolved.id
		) {
			return { type: resolved.kind, id: resolved.id, modId: resolved.modId };
		}
		return null;
	});
	let entity = $derived(entityRef ? findGameEntity(entityRef) : null);
	let link = $derived(href === null ? null : href ?? (entity ? entityHref({
		type: entity.kind, id: entity.data.id, modId: entity.data.mod ?? 'sts2'
	}) : ref ? null : resolved?.href ?? (resolved?.kind === "card" ? cardWikiHref(label) : null)));
	let isEntityKind = $derived(
		!!entity && (entity.kind === "card" || entity.kind === "relic" || entity.kind === "potion")
	);
	let useEntityTip = $derived(isEntityKind && (!locale || locale === getLocale()));

	let iconInfo = $derived.by(
		(): {
			kind: "power" | "relic" | "card" | "potion";
			src: string | null;
			name: string;
		} => {
			if (iconSrc) return { kind: iconKind, src: iconSrc, name: "" };
			if (entity) {
				const src = entity.kind === "card" ? cardIcon(entity.data)
					: entity.kind === "relic" || entity.kind === "potion" ? entity.data.image : entity.data.icon;
				return { kind: entity.kind === "keyword" ? "power" : entity.kind, src: src ?? null, name: "" };
			}
			if (icon)
				return {
					kind: "power",
					src: resolveIconSrc({
						kind: "entity",
						ref: { type: "power", id: "" },
						name: icon,
					}),
					name: icon,
				};
			if (!resolved) return { kind: "power", src: null, name: "" };
			const kind = resolved.kind;
			const ref: ScopedEntityRef = { type: kind, id: resolved.id ?? "", modId: resolved.modId };
			const name = kind === "card" ? label : resolved.name;
			return {
				kind,
				src: resolveIconSrc({ kind: "entity", ref, name }),
				name: kind === "card" ? "" : resolved.name,
			};
		},
	);

	let hasIcon = $derived(showIcons && (!!iconInfo.src || !!iconLabel));
	let isCurrent = $derived(currentProp ?? isSelfLink(page.url.pathname, link));
</script>

{#snippet content()}{#if hasIcon}<WikiIcon
			src={iconInfo.src ?? ""}
			label={iconLabel}
		/>{/if}{#if children}{@render children()}{:else}{label}{/if}{/snippet}

{#snippet entityTip()}{#if entity}<EntityTooltip {entity} />{/if}{/snippet}

<Trigger
	href={link}
	current={isCurrent}
	tipHtml={useEntityTip ? "" : tip}
	tipContent={useEntityTip ? entityTip : undefined}
	{linkClass}
	{termClass}
	children={content}
/>
