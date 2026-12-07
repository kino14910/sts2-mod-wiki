import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { isSafeSourcePath, isValidSectionKey, validateWikiContent } from '../../src/lib/server/wiki/validation.ts'

const projectRoot = path.resolve(fileURLToPath(new URL('../..', import.meta.url)))

export const WIKI_LOCALES = ['eng', 'zhs']
const ENTITY_KINDS = new Set(['cards', 'relics', 'potions', 'powers', 'keywords', 'characters'])
const ENTITY_TYPE = { cards: 'card', relics: 'relic', potions: 'potion', powers: 'power', keywords: 'keyword', characters: 'character' }

export function hashContent(content) {
	return `sha256:${crypto.createHash('sha256').update(content, 'utf8').digest('hex')}`
}

function readJson(file) {
	try {
		return JSON.parse(fs.readFileSync(file, 'utf8'))
	} catch (error) {
		throw new Error(`Invalid JSON at ${file}: ${error.message}`)
	}
}

function directories(dir) {
	return fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name) : []
}

/**
 * Reads `content/wiki/<kind>/<id>/<locale>/<sectionKey>.(md|json)` plus the per-locale
 * `sections.json` metadata. The layout is the only language signal; file names never encode it.
 */
export function scanWikiContent(root = projectRoot) {
	const contentRoot = path.join(root, 'content/wiki')
	const files = []
	const errors = []
	const seenPaths = new Set()

	const collect = (kind, modId, entityId, pageSlug, dir) => {
		const metaPath = path.join(dir, 'sections.json')
		const meta = fs.existsSync(metaPath) ? readJson(metaPath) : {}
		for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
			if (!entry.isFile() || entry.name === 'sections.json') continue
			const sectionKey = entry.name.replace(/\.(md|json)$/, '')
			const sourcePath = path.relative(root, path.join(dir, entry.name)).split(path.sep).join('/')
			if (!isValidSectionKey(sectionKey)) {
				errors.push(`Invalid section key "${sectionKey}" in ${sourcePath}`)
				continue
			}
			if (!isSafeSourcePath(sourcePath)) {
				errors.push(`Unsafe source path "${sourcePath}"`)
				continue
			}
			if (seenPaths.has(sourcePath)) {
				errors.push(`Duplicate source path "${sourcePath}"`)
				continue
			}
			seenPaths.add(sourcePath)
			const content = fs.readFileSync(path.join(dir, entry.name), 'utf8').replaceAll('\r\n', '\n')
			const contentError = validateWikiContent(content)
			if (contentError) {
				errors.push(`Invalid content in "${sourcePath}": ${contentError}`)
				continue
			}
			const info = meta[sectionKey] ?? {}
			const locale = path.basename(dir)
			files.push({
				kind,
				modId,
				entityType: ENTITY_TYPE[kind] ?? null,
				entityId,
				pageSlug,
				locale,
				sectionKey,
				title: typeof info.title === 'string' ? info.title : sectionKey,
				sortOrder: Number.isFinite(info.sortOrder) ? info.sortOrder : 0,
				headingLevel: info.headingLevel === 3 || info.headingLevel === 4 ? info.headingLevel : 2,
				contentType: info.contentType === 'table' || info.contentType === 'structured' ? info.contentType : 'markdown',
				sourcePath,
				contentHash: hashContent(content),
				content
			})
		}
	}

	for (const kind of directories(contentRoot)) {
		if (kind === 'mods') {
			for (const modId of directories(path.join(contentRoot, kind))) {
				for (const slug of directories(path.join(contentRoot, kind, modId))) {
					for (const locale of directories(path.join(contentRoot, kind, modId, slug))) {
						if (!WIKI_LOCALES.includes(locale)) { errors.push(`Unknown locale directory "${locale}"`); continue }
						collect('mods', modId, null, slug, path.join(contentRoot, kind, modId, slug, locale))
					}
				}
			}
			continue
		}
		if (!ENTITY_KINDS.has(kind)) { errors.push(`Unknown content kind "${kind}"`); continue }
		for (const id of directories(path.join(contentRoot, kind))) {
			for (const locale of directories(path.join(contentRoot, kind, id))) {
				if (!WIKI_LOCALES.includes(locale)) { errors.push(`Unknown locale directory "${locale}"`); continue }
				collect(kind, 'sts2', id, null, path.join(contentRoot, kind, id, locale))
			}
		}
	}

	return { files, errors }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const result = scanWikiContent()
	if (result.errors.length) {
		for (const error of result.errors) console.error(`[wiki] ${error}`)
		process.exit(1)
	}
	console.log(JSON.stringify(result.files.map(({ content, ...rest }) => rest), null, 2))
}
