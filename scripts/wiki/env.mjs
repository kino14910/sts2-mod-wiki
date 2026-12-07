import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = path.resolve(fileURLToPath(new URL('../..', import.meta.url)))

/** Mirrors scripts/db-migrate.mjs so every wiki script reads the same local .env. */
export function loadWikiEnv() {
	const file = path.join(projectRoot, '.env')
	if (!fs.existsSync(file)) return
	for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
		const match = line.match(/^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*)\s*$/)
		if (match && !process.env[match[1]]) process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, '')
	}
}

export function requireDatabaseUrl() {
	loadWikiEnv()
	const connectionString = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL
	if (!connectionString) throw new Error('DATABASE_URL or DATABASE_URL_UNPOOLED is not configured')
	return connectionString
}
