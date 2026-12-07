import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from 'pg'

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)))
const migrationsDir = path.join(root, 'postgres/migrations')

function loadEnvFile() {
	const file = path.join(root, '.env')
	if (!fs.existsSync(file)) return
	for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
		const match = line.match(/^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*)\s*$/)
		if (match && !process.env[match[1]]) process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, '')
	}
}

function migrationFiles() {
	if (!fs.existsSync(migrationsDir)) return []
	return fs.readdirSync(migrationsDir).filter((name) => name.endsWith('.sql')).sort()
}

loadEnvFile()

const connectionString = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL
if (!connectionString) throw new Error('DATABASE_URL or DATABASE_URL_UNPOOLED is not configured')

const client = new Client({ connectionString })
try {
	await client.connect()
	await client.query('BEGIN')
	await client.query(fs.readFileSync(path.join(root, 'postgres/schema.sql'), 'utf8'))
	await client.query(
		`CREATE TABLE IF NOT EXISTS wiki_schema_migrations (
			name text PRIMARY KEY,
			applied_at text NOT NULL DEFAULT wiki_now()
		)`
	)
	for (const name of migrationFiles()) {
		const applied = await client.query('SELECT 1 FROM wiki_schema_migrations WHERE name = $1', [name])
		if (applied.rowCount) continue
		await client.query(fs.readFileSync(path.join(migrationsDir, name), 'utf8'))
		await client.query('INSERT INTO wiki_schema_migrations (name) VALUES ($1) ON CONFLICT DO NOTHING', [name])
		console.log(`applied ${name}`)
	}
	await client.query('COMMIT')
	console.log('Postgres schema applied')
} catch (error) {
	await client.query('ROLLBACK')
	throw error
} finally {
	await client.end()
}
