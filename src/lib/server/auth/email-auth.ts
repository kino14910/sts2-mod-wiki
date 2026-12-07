import { isAllowedEmail } from '#lib/email-domain'
import { WikiCollaborationError } from '#lib/server/wiki/access'
import { sessionCookie, signSession } from './cookie-session'
import { hashPassword, verifyPassword } from './password'
import { findUserBySubject, findUserRowById, findUserRowBySubject, findUserRowByUsername } from './users'
import { assertWithinLimit } from './rate-limit'
import type { AuthSession } from './session'

const LIMIT_WINDOW_MS = 10 * 60 * 1000
const REGISTER_LIMIT = 10
const PASSWORD_CHANGE_LIMIT = 10
const MIN_NAME_LENGTH = 2
const MAX_NAME_LENGTH = 32
const MAX_IDENTIFIER_LENGTH = 64

function normalizeName(value: unknown, kind: 'Username' | 'Nickname'): string {
	const code = `BAD_${kind.toUpperCase()}` as 'BAD_USERNAME' | 'BAD_NICKNAME'
	if (typeof value !== 'string')
		throw new WikiCollaborationError(400, `${kind} is required`, code)
	const name = value.replace(/\s+/g, ' ').trim()
	if (name.length < MIN_NAME_LENGTH || name.length > MAX_NAME_LENGTH)
		throw new WikiCollaborationError(400, `${kind} must be 2-32 characters`, code)
	if (/[<>\u0000-\u001f\u007f]/.test(name))
		throw new WikiCollaborationError(400, `${kind} contains invalid characters`, code)
	return name
}

function normalizeUsername(value: unknown): string {
	return normalizeName(value, 'Username')
}

/** An omitted or blank nickname falls back to the username. */
function normalizeNickname(value: unknown, fallback: string): string {
	if (value === undefined || value === null) return fallback
	if (typeof value !== 'string')
		throw new WikiCollaborationError(400, 'Nickname must be a string', 'BAD_NICKNAME')
	if (value.replace(/\s+/g, ' ').trim() === '') return fallback
	return normalizeName(value, 'Nickname')
}

function body(input: unknown): Record<string, unknown> {
	if (!input || typeof input !== 'object' || Array.isArray(input))
		throw new WikiCollaborationError(400, 'Invalid JSON body', 'BAD_INPUT')
	return input as Record<string, unknown>
}

function password(value: unknown): string {
	if (typeof value !== 'string' || value.length < 8 || value.length > 128)
		throw new WikiCollaborationError(400, 'Password must be 8-128 characters', 'BAD_PASSWORD')
	return value
}

function registrationCredentials(input: unknown): { email: string; password: string } {
	const fields = body(input)
	if (!isAllowedEmail(fields.email))
		throw new WikiCollaborationError(400, 'Only @qq.com email addresses can sign in', 'EMAIL_DOMAIN_NOT_ALLOWED')
	return { email: fields.email as string, password: password(fields.password) }
}

function loginCredentials(input: unknown): { identifier: string; password: string } {
	const fields = body(input)
	const identifier = typeof fields.identifier === 'string' ? fields.identifier.trim() : ''
	if (!identifier || identifier.length > MAX_IDENTIFIER_LENGTH)
		throw new WikiCollaborationError(400, 'Username or email is required', 'BAD_IDENTIFIER')
	return { identifier, password: password(fields.password) }
}

async function issueSession(db: WikiDatabase, secret: string, subject: string) {
	const session = await findUserBySubject(db, subject)
	if (!session) throw new WikiCollaborationError(403, 'Account is not active', 'FORBIDDEN')
	return { session, cookie: sessionCookie(await signSession(subject, secret)) }
}

export async function registerWithEmail(
	db: WikiDatabase, secret: string, input: unknown, ipHash = 'unknown', now = Date.now()
) {
	const { email, password: rawPassword } = registrationCredentials(input)
	const fields = input as Record<string, unknown>
	const username = normalizeUsername(fields.username)
	const nickname = normalizeNickname(fields.nickname, username)
	await assertWithinLimit(db, `register:${ipHash}`, REGISTER_LIMIT, LIMIT_WINDOW_MS, now)
	if (await findUserRowBySubject(db, email))
		throw new WikiCollaborationError(409, 'An account with this email already exists', 'EMAIL_TAKEN')
	if (await findUserRowByUsername(db, username))
		throw new WikiCollaborationError(409, 'This username is already taken', 'USERNAME_TAKEN')

	const passwordHash = await hashPassword(rawPassword)
	const userId = `user:${email}`
	try {
		await db.prepare(`INSERT INTO users (id, auth_subject, username, nickname, email, password_hash, role, status)
			VALUES (?, ?, ?, ?, ?, ?, 'member', 'active')`)
			.bind(userId, email, username, nickname, email, passwordHash).run()
	} catch (cause) {
		if (String(cause).includes('UNIQUE')) {
			if (await findUserRowByUsername(db, username))
				throw new WikiCollaborationError(409, 'This username is already taken', 'USERNAME_TAKEN')
			throw new WikiCollaborationError(409, 'An account with this email already exists', 'EMAIL_TAKEN')
		}
		throw cause
	}
	return issueSession(db, secret, email)
}

export async function loginWithEmail(db: WikiDatabase, secret: string, input: unknown): Promise<{
	session: AuthSession
	cookie: string
}> {
	const { identifier, password: rawPassword } = loginCredentials(input)
	const row = identifier.includes('@')
		? await findUserRowBySubject(db, identifier)
		: await findUserRowByUsername(db, identifier)
	if (!row || !(await verifyPassword(rawPassword, row.password_hash)))
		throw new WikiCollaborationError(401, 'Invalid username or password', 'INVALID_CREDENTIALS')
	return issueSession(db, secret, row.auth_subject)
}

export async function changeUsername(
	db: WikiDatabase,
	userId: string,
	input: unknown
): Promise<{ username: string; nickname: string }> {
	const username = normalizeUsername(body(input).username)
	const row = await findUserRowById(db, userId)
	if (!row) throw new WikiCollaborationError(404, 'Account not found', 'NOT_FOUND')
	const nickname = row.nickname?.trim() || row.username
	if (row.username === username) return { username, nickname }
	const existing = await findUserRowByUsername(db, username)
	if (existing && existing.id !== userId)
		throw new WikiCollaborationError(409, 'This username is already taken', 'USERNAME_TAKEN')

	// A nickname that still mirrors the username follows the rename; a custom one stays.
	const nextNickname = nickname === row.username ? username : nickname
	let result: WikiResult<unknown>[]
	try {
		result = await db.batch([
			db.prepare('UPDATE users SET username = ?, nickname = ? WHERE id = ?').bind(username, nextNickname, userId),
			// Comments keep a display-name snapshot, so existing discussions follow the rename.
			db.prepare('UPDATE comments SET author_name = ? WHERE author_user_id = ?').bind(nextNickname, userId)
		])
	} catch (cause) {
		if (String(cause).includes('UNIQUE'))
			throw new WikiCollaborationError(409, 'This username is already taken', 'USERNAME_TAKEN')
		throw cause
	}
	if (Number(result[0].meta?.changes ?? 0) !== 1)
		throw new WikiCollaborationError(404, 'Account not found', 'NOT_FOUND')
	return { username, nickname: nextNickname }
}

export async function changeNickname(
	db: WikiDatabase,
	userId: string,
	input: unknown
): Promise<{ nickname: string }> {
	const nickname = normalizeName(body(input).nickname, 'Nickname')
	const row = await findUserRowById(db, userId)
	if (!row) throw new WikiCollaborationError(404, 'Account not found', 'NOT_FOUND')
	const result = await db.batch([
		db.prepare('UPDATE users SET nickname = ? WHERE id = ?').bind(nickname, userId),
		// Comments keep a display-name snapshot, so existing discussions follow the new nickname.
		db.prepare('UPDATE comments SET author_name = ? WHERE author_user_id = ?').bind(nickname, userId)
	])
	if (Number(result[0].meta?.changes ?? 0) !== 1)
		throw new WikiCollaborationError(404, 'Account not found', 'NOT_FOUND')
	return { nickname }
}

export async function changePassword(
	db: WikiDatabase,
	userId: string,
	input: unknown,
	now = Date.now()
): Promise<void> {
	if (!input || typeof input !== 'object' || Array.isArray(input))
		throw new WikiCollaborationError(400, 'Invalid JSON body', 'BAD_INPUT')
	const body = input as Record<string, unknown>
	if (typeof body.currentPassword !== 'string' || !body.currentPassword)
		throw new WikiCollaborationError(400, 'Current password is required', 'BAD_PASSWORD')
	if (typeof body.newPassword !== 'string' || body.newPassword.length < 8 || body.newPassword.length > 128)
		throw new WikiCollaborationError(400, 'Password must be 8-128 characters', 'BAD_PASSWORD')
	await assertWithinLimit(db, `password-change:${userId}`, PASSWORD_CHANGE_LIMIT, LIMIT_WINDOW_MS, now)
	const row = await findUserRowById(db, userId)
	if (!row || !(await verifyPassword(body.currentPassword, row.password_hash)))
		throw new WikiCollaborationError(401, 'Current password is incorrect', 'INVALID_PASSWORD')
	await db
		.prepare('UPDATE users SET password_hash = ? WHERE id = ?')
		.bind(await hashPassword(body.newPassword), userId)
		.run()
}
