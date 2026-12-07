import { findGameEntity } from '#lib/data/entities'
import {
	entityKey,
	isValidEntityRef,
	isValidModId,
	modPageKey,
	type EntityRef,
	type PageType,
	type WikiPageRef
} from '#lib/entities'
import type { WikiLocale } from '#lib/wiki-locale'
import {
	countPendingProposalsByPage,
	findPageByEntity,
	findPageByModSlug,
	findRevisionsByIds,
	listLocalesByPage,
	listSectionsByPage,
	listTranslationsByPage
} from './repository'
import { composeSections, documentFromSections } from './sections'
import { ensureCardSections } from './card-initialization'
import { canonicalWikiEntity, ensureCanonicalIdentities, pinEntityOwnership } from './identity-catalog'
import type {
	WikiPageMeta,
	WikiPageRow,
	WikiPageView,
	WikiRevisionRow,
	WikiSectionView,
	WikiSource,
	WikiTranslationRow
} from './types'

const NO_SECTIONS: WikiSectionView[] = []

/** Batch read for one page and one locale: no per-section queries and no cross-locale fallback. */
async function readSections(
	db: WikiDatabase,
	page: WikiPageRow,
	locale: WikiLocale
): Promise<WikiSectionView[]> {
	const [sections, translationRows, localeRows, pendingRows] = await Promise.all([
		listSectionsByPage(db, page.id),
		listTranslationsByPage(db, page.id, locale),
		listLocalesByPage(db, page.id),
		countPendingProposalsByPage(db, page.id)
	])
	const translations = new Map<string, WikiTranslationRow>(translationRows.map((row) => [row.section_id, row]))
	const revisions = await findRevisionsByIds(
		db,
		translationRows.flatMap((row) => (row.current_revision_id ? [row.current_revision_id] : []))
	)
	const locales = new Map<string, WikiLocale[]>()
	for (const row of localeRows) {
		const list = locales.get(row.section_id)
		if (list) list.push(row.locale)
		else locales.set(row.section_id, [row.locale])
	}
	const pending = new Map<string, number>(pendingRows.map((row) => [row.translation_id, Number(row.total)]))
	return composeSections({
		sections,
		translations,
		revisions: revisions as Map<string, WikiRevisionRow>,
		locales,
		pending
	})
}

function buildView(
	page: WikiPageRef,
	game: ReturnType<typeof findGameEntity>,
	sections: WikiSectionView[],
	row: WikiPageRow | null,
	source: WikiSource,
	slug: string,
	pageType: PageType,
	modId: string | null,
	locale: WikiLocale
): WikiPageView {
	const meta: WikiPageMeta = {
		key: page.kind === 'entity' ? entityKey(page.ref) : modPageKey(page),
		pageId: row?.id ?? null,
		slug,
		modId,
		pageType,
		source,
		sectionCount: sections.length,
		locale,
		missingCount: sections.filter((section) => section.translation === null).length,
		pendingCount: sections.reduce((total, section) => total + section.pendingProposals, 0)
	}
	return {
		page,
		entity: page.kind === 'entity' ? page.ref : null,
		game,
		sections,
		document: documentFromSections(sections),
		meta
	}
}

export async function loadWikiPage(
	db: WikiDatabase | null,
	inputRef: EntityRef,
	locale: WikiLocale
): Promise<WikiPageView> {
	const ref = canonicalWikiEntity(inputRef) ?? inputRef
	const page: WikiPageRef = { kind: 'entity', ref }
	const game = isValidEntityRef(ref) ? findGameEntity(ref) : null
	const slug = entityKey(ref)
	const modId = game ? game.data.mod ?? null : null

	if (!db) return buildView(page, game, NO_SECTIONS, null, 'unavailable', slug, 'entity', modId, locale)

	try {
		await ensureCanonicalIdentities(db)
		if (!game) return buildView(page, game, NO_SECTIONS, null, 'none', slug, 'entity', modId, locale)
		await pinEntityOwnership(db, ref)
		if (game.kind === 'card') await ensureCardSections(db, { ...game.data, rawId: game.data.id, id: ref.id })
		const row = await findPageByEntity(db, ref)
		if (!row) return buildView(page, game, NO_SECTIONS, null, 'none', slug, 'entity', modId, locale)
		const allSections = await readSections(db, row, locale)
		const sections = ref.type === 'card' ? allSections.filter((s) => s.contentType === 'markdown') : allSections
		return buildView(page, game, sections, row, 'database', row.slug, row.page_type, row.mod_id, locale)
	} catch (error) {
		console.warn('[wiki] database read failed', slug, error)
		return buildView(page, game, NO_SECTIONS, null, 'unavailable', slug, 'entity', modId, locale)
	}
}

export async function loadModWikiPage(
	db: WikiDatabase | null,
	modId: string,
	slug: string,
	locale: WikiLocale
): Promise<WikiPageView> {
	const page: WikiPageRef = { kind: 'mod', modId, slug }
	if (!db || !isValidModId(modId)) {
		return buildView(page, null, NO_SECTIONS, null, 'unavailable', slug, 'mod', modId, locale)
	}

	try {
		await ensureCanonicalIdentities(db)
		const row = await findPageByModSlug(db, modId, slug)
		if (!row) return buildView(page, null, NO_SECTIONS, null, 'none', slug, 'mod', modId, locale)
		const sections = await readSections(db, row, locale)
		return buildView(page, null, sections, row, 'database', row.slug, row.page_type, row.mod_id, locale)
	} catch (error) {
		console.warn('[wiki] database read failed', modPageKey(page), error)
		return buildView(page, null, NO_SECTIONS, null, 'unavailable', slug, 'mod', modId, locale)
	}
}
