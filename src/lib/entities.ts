import { publicEntityId } from './entity-identity.ts'
export { initializePublicEntityRefs, registerPublicEntityRefs, resolvePublicEntityRef, publicEntityId, toPublicEntityRef, publicEntityKey } from './entity-identity.ts'

export const ENTITY_TYPES = ['card', 'relic', 'potion', 'power', 'keyword', 'character'] as const

export type EntityType = (typeof ENTITY_TYPES)[number]

export interface EntityRef {
	type: EntityType
	id: string
}

export type ScopedEntityRef = EntityRef & { modId?: string }
export type ResolvedEntityRef = EntityRef & { modId: string }

const ENTITY_TYPE_SET = new Set<string>(ENTITY_TYPES)
const MAX_ID_LENGTH = 191

export function isEntityType(value: string): value is EntityType {
	return ENTITY_TYPE_SET.has(value)
}

export function isValidEntityId(id: string): boolean {
	return id.length > 0 && id.length <= MAX_ID_LENGTH && !/[\u0000-\u001f\u007f]/.test(id)
}

export function isValidEntityRef(ref: EntityRef): boolean {
	return isEntityType(ref.type) && isValidEntityId(ref.id)
}

export function entityKey(ref: EntityRef): string {
	return `${ref.type}:${ref.id}`
}

export function entitySlug(ref: EntityRef): string {
	return entityKey(ref)
}

export function parseEntityKey(key: string): EntityRef | null {
	const separator = key.indexOf(':')
	if (separator < 1) return null
	const type = key.slice(0, separator)
	const id = key.slice(separator + 1)
	if (!isEntityType(type) || !isValidEntityId(id)) return null
	return { type, id }
}

const HREF_TYPE_SEGMENTS: Record<string, EntityType> = {
	cards: 'card',
	relic: 'relic',
	power: 'power',
	potions: 'potion',
	keywords: 'keyword'
}

function refFromId(type: EntityType, raw: string): ScopedEntityRef | null {
	try {
		const id = decodeURIComponent(raw)
		return isValidEntityRef({ type, id }) ? { type, id } : null
	} catch {
		return null
	}
}

/** entityHref 的逆解析：站内实体链接 → ref，供 Navbox / 旧 Wiki token 复用。 */
export function refFromEntityHref(href: string | null | undefined): ScopedEntityRef | null {
	if (!href) return null
	const hash = href.indexOf('#')
	const fragment = hash >= 0 ? href.slice(hash + 1) : ''
	const pathname = (hash >= 0 ? href.slice(0, hash) : href).split('?')[0]

	const direct = /^\/(cards|relic|power|potions|keywords)\/([^/]+)\/?$/.exec(pathname)
	if (direct) return refFromId(HREF_TYPE_SEGMENTS[direct[1]], direct[2])

	const anchored = /^\/(potions|keywords)\/?$/.exec(pathname)
	if (anchored && fragment) {
		const type = HREF_TYPE_SEGMENTS[anchored[1]]
		return refFromId(type, type === 'potion' ? fragment.replace(/^potion-/, '') : fragment)
	}
	return null
}

export function entityHref(ref: ScopedEntityRef): string | null {
	const publicId = publicEntityId(ref)
	if (publicId === null) return null
	const id = encodeURIComponent(publicId)
	// SvelteKit prerender compares fragment text against literal DOM ids.
	const fragment = id.replaceAll('%3A', ':')
	switch (ref.type) {
		case 'card':
			return `/cards/${id}`
		case 'relic':
			return `/relic/${id}`
		case 'power':
			return `/power/${id}`
		case 'potion':
			return `/potions#potion-${fragment}`
		case 'keyword':
			return `/keywords#${fragment}`
		case 'character':
			return `/cards?color=${id}`
	}
}

export type PageType = 'entity' | 'mod'
export type RevisionSourceType =
	| 'mod_seed'
	| 'mod_update'
	| 'community'
	| 'moderation'
	| 'rollback'

export interface ModPageRef {
	modId: string
	slug: string
	entityType?: EntityType
	entityId?: string
}

export type WikiPageRef =
	| { kind: 'entity'; ref: EntityRef }
	| { kind: 'mod'; modId: string; slug: string }

export function isValidModId(value: string): boolean {
	return /^[a-z0-9][a-z0-9._-]{0,63}$/.test(value)
}

export function modPageKey(ref: ModPageRef): string {
	return `mod:${ref.modId}:${ref.slug}`
}

export function parseModPageKey(key: string): ModPageRef | null {
	if (!key.startsWith('mod:')) return null
	const rest = key.slice(4)
	const separator = rest.indexOf(':')
	if (separator < 1) return null
	const modId = rest.slice(0, separator)
	const slug = rest.slice(separator + 1)
	if (!isValidModId(modId) || slug.length === 0) return null
	return { modId, slug }
}

export function modPageHref(ref: ModPageRef): string {
	const segments = ref.slug.split('/').map(encodeURIComponent).join('/')
	return `/mods/${encodeURIComponent(ref.modId)}/wiki/${segments}`
}

export function wikiPageKey(page: WikiPageRef): string {
	return page.kind === 'entity' ? entityKey(page.ref) : modPageKey(page)
}
