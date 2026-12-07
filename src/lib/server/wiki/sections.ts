import { parseWikiDocument, type WikiDocument } from '#lib/wiki-document'
import type { WikiLocale } from '#lib/wiki-locale'
import type {
	WikiRevisionRow,
	WikiSectionRow,
	WikiSectionView,
	WikiTranslationRow,
	WikiTranslationView
} from './types'

export const DOCUMENT_SECTION_KEY = 'document'

export const CANONICAL_SECTION_KEYS = [
	'overview',
	'effect-analysis',
	'mechanics',
	'strategy',
	'synergies',
	'history'
] as const

export interface SectionCompositionInput {
	sections: WikiSectionRow[]
	translations: Map<string, WikiTranslationRow>
	revisions: Map<string, WikiRevisionRow>
	locales: Map<string, WikiLocale[]>
	pending: Map<string, number>
}

/** Missing translations stay `null`; content is never silently taken from another locale. */
export function composeSections(input: SectionCompositionInput): WikiSectionView[] {
	return input.sections.map((row) => {
		const translation = input.translations.get(row.id)
		const revision = translation?.current_revision_id
			? input.revisions.get(translation.current_revision_id)
			: undefined
		const view: WikiTranslationView | null = translation
			? {
					id: translation.id,
					locale: translation.locale,
					title: translation.title,
					content: translation.content,
					status: translation.status,
					version: translation.version,
					revisionId: translation.current_revision_id,
					revisionNo: revision?.revision_no ?? null,
					sourceType: revision?.source_type ?? null,
					sourceReference: revision?.source_reference ?? null,
					updatedAt: revision?.created_at ?? translation.updated_at
				}
			: null
		return {
			key: row.section_key,
			sectionId: row.id,
			contentType: row.content_type,
			sortOrder: row.sort_order,
			headingLevel: row.heading_level,
			translation: view,
			availableLocales: input.locales.get(row.id) ?? [],
			pendingProposals: view ? input.pending.get(view.id) ?? 0 : 0,
			source: 'database'
		}
	})
}

export function documentFromSections(sections: WikiSectionView[]): WikiDocument | null {
	const section = sections.find((item) => item.key === DOCUMENT_SECTION_KEY)
	const content = section?.translation?.content
	if (!content) return null
	try {
		return parseWikiDocument(JSON.parse(content))
	} catch {
		return null
	}
}
