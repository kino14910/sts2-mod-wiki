<script lang="ts">
	import { tick } from 'svelte'
	import { WikiHeading } from '#lib/features/wiki-content'
	import { getWikiLocale } from '#lib/wiki-locale'
	import { m } from '#lib/paraglide/messages'
	import { wikiLocaleLabel, wikiUi, type ArticleContent, type ArticleSection } from '#lib/wiki-article'
	import type { TranslationEditResult, WikiViewer } from '#lib/wiki-collaboration'
	import WikiSectionContent from './WikiSectionContent.svelte'
	import WikiSectionEditor from './WikiSectionEditor.svelte'
	import WikiHistoryPanel from './WikiHistoryPanel.svelte'

	let { section, viewer, context, onChanged, heading = true }: {
		section: ArticleSection; viewer: WikiViewer; context?: ArticleContent['context']
		onChanged: () => void | Promise<void>; heading?: boolean
	} = $props()
	let ui = $derived(wikiUi(getWikiLocale()))
	let canEdit = $derived(viewer.session?.status === 'active' && viewer.permissions.includes('wiki:proposal:create'))
	let canPublish = $derived(viewer.permissions.includes('wiki:revision:publish'))
	let canRevert = $derived(viewer.permissions.includes('wiki:revision:revert'))
	let snapshot = $state<{ translationId: string; version: number; title: string; content: string } | null>(null)
	let history = $state(false)
	let message = $state('')
	let notice = $state('')
	let creating = $state(false)
	let contentElement: HTMLDivElement | undefined
	let revision = $derived(`${section.published?.translationId ?? section.key}:${section.published?.version ?? 0}`)
	let statusLabel = $derived(
		!section.published ? '' :
		section.published.status === 'draft' ? ui.statusDraft :
		section.pendingProposals > 0 ? ui.statusPending : ui.statusPublished
	)
	function registerContent(element: HTMLDivElement) {
		contentElement = element
		return () => { if (contentElement === element) contentElement = undefined }
	}

	function edit() {
		if (!viewer.session) { document.getElementById('community-account')?.click(); return }
		if (!canEdit || !section.published) { notice = ui.readOnly; return }
		snapshot = {
			translationId: section.published.translationId,
			version: section.published.version,
			title: section.published.title,
			content: section.published.content
		}
		message = ''
	}
	async function restoreFocus() {
		snapshot = null
		await tick()
		contentElement?.querySelector<HTMLButtonElement>('.mw-editsection button')?.focus()
	}
	async function saved(result: TranslationEditResult) {
		message = result.kind === 'published' ? m.wiki_edit_saved() : m.wiki_edit_pending()
		await onChanged()
		await restoreFocus()
	}
	async function createTranslation() {
		if (!section.sectionId || creating) return
		if (!viewer.session) { document.getElementById('community-account')?.click(); return }
		creating = true
		notice = ''
		try {
			const response = await fetch('/api/wiki/translations', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ sectionId: section.sectionId, locale: getWikiLocale(), title: section.title })
			})
			if (!response.ok) {
				const body = (await response.json().catch(() => null)) as { message?: string } | null
				notice = body?.message ?? ui.error
				return
			}
			await onChanged()
		} catch {
			notice = ui.error
		} finally {
			creating = false
		}
	}
</script>

<div {@attach registerContent} class="wiki-section" data-section-key={section.key} data-section-id={section.sectionId}
	data-translation-id={section.published?.translationId} data-version={section.published?.version}>
	{#snippet actions()}
		{#if section.published}
			<span class="opacity-60">{wikiLocaleLabel(section.published.locale)} · {statusLabel}</span>
			<button type="button" class="hover:underline" aria-expanded={history} aria-controls={`${section.id}-history`} onclick={() => (history = !history)}>{ui.history}</button>
		{/if}
	{/snippet}
	{#if heading}
		<WikiHeading id={section.id} title={section.title} level={section.level} onEdit={edit} {actions} />
	{:else}
		<div class="mb-2 flex flex-wrap items-center gap-3 text-xs text-link">
			<button class="mw-editsection hover:underline" type="button" aria-label={`${ui.edit}: ${section.title}`} onclick={edit}>[{ui.edit}]</button>
			{@render actions()}
		</div>
	{/if}
	{#if snapshot && section.published}
		<WikiSectionEditor section={section.published} {snapshot} {canPublish} {context} onSaved={saved} onCancel={restoreFocus} onRefresh={onChanged} />
	{:else if section.published}
		<WikiSectionContent
			blocks={section.blocks}
			markdown={section.published.contentType === 'markdown' ? section.published.content : null}
			{context}
		/>
	{:else}
		<p class="my-2 text-xs text-muted">{ui.missing}</p>
		{#if canEdit && section.sectionId}
			<button type="button" class="text-xs text-link hover:underline disabled:opacity-50" disabled={creating} onclick={createTranslation}>
				{creating ? ui.creating : ui.createTranslation}
			</button>
		{/if}
	{/if}
	{#if notice}<p role="status" class="my-2 text-xs text-muted">{notice}</p>{/if}
	{#if message}<p role="status" class="my-2 text-sm text-emerald-300">{message}</p>{/if}
	<div id={`${section.id}-history`}>
		{#if history && section.published}
			{#key revision}<WikiHistoryPanel translationId={section.published.translationId} baseVersion={section.published.version} {canRevert} onReverted={onChanged} initiallyOpen />{/key}
		{/if}
	</div>
</div>
