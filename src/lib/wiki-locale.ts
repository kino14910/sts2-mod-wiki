import { getLocale } from '#lib/paraglide/runtime'

/** Wiki content locales are the game's own localization identifiers. */
export const WIKI_LOCALES = ['eng', 'zhs'] as const

export type WikiLocale = (typeof WIKI_LOCALES)[number]

export const DEFAULT_WIKI_LOCALE: WikiLocale = 'eng'

const LOCALE_SET = new Set<string>(WIKI_LOCALES)

export function isWikiLocale(value: unknown): value is WikiLocale {
	return typeof value === 'string' && LOCALE_SET.has(value)
}

/** Application-boundary conversion; unknown identifiers never fall back silently. */
export function normalizeWikiLocale(value: unknown): WikiLocale | null {
	return isWikiLocale(value) ? value : null
}

export function requireWikiLocale(value: unknown): WikiLocale {
	const locale = normalizeWikiLocale(value)
	if (!locale) throw new Error(`Unsupported wiki locale: ${String(value)}`)
	return locale
}

/** Paraglide uses the same identifiers, so the mapping is explicit rather than implicit. */
export function toParaglideLocale(locale: WikiLocale): 'eng' | 'zhs' {
	return locale
}

export function getParaglideLocale(): 'eng' | 'zhs' {
	return toParaglideLocale(getWikiLocale())
}

export function getWikiLocale(): WikiLocale {
	return normalizeWikiLocale(getLocale()) ?? DEFAULT_WIKI_LOCALE
}

export function otherWikiLocale(locale: WikiLocale): WikiLocale {
	return locale === 'eng' ? 'zhs' : 'eng'
}
