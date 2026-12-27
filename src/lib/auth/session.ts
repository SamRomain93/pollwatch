import 'server-only'

import { sql } from 'drizzle-orm'
import { cookies } from 'next/headers'

import { db } from '@/lib/db'
import type { users } from '@/lib/db/schema'
import { safeRedirect } from '@/lib/safe-redirect'

import { isAdminRole } from './capabilities'
import {
  CHALLENGE_TTL_SECONDS, challengeUserId, getFactor, installFactor, openSeed, readChallenge,
  reserveVerification, takeAuthenticatorCode, takeRecoveryCode, tokenHash, writeChallenge,
  type AuthTx, type ChallengePurpose, type CodeKind,
} from './mfa'
import { base32, mfaConfiguration } from './mfa-crypto'
import { generateToken, hashToken, verifyPassword } from './password'

export const SESSION_COOKIE = 'pw_session'
const CHALLENGE_COOKIE = 'pw_admin_challenge'
const VOLUNTEER_TTL_MS = 30 * 24 * 60 * 60 * 1000
const ADMIN_TTL_MS = 12 * 60 * 60 * 1000

export type SessionUser = {
  userId: string
  username: string
  role: (typeof users.$inferSelect)['role']
  volunteerId: string | null
  firstName: string | null
  lastName: string | null
  email: string | null
}

type Account = { id: string; role: SessionUser['role']; username: string; password_hash: string }
type CookieStore = Awaited<ReturnType<typeof cookies>>
type NewSession = { token: string; expiresAt: Date }

async function lockAccount(tx: AuthTx, userId: string) {
  const { rows: [account] } = await tx.execute<Account>(sql`
    select u.id, u.role, u.username, u.password_hash from public.users u
    where u.id = ${userId} and u.is_active for update
  `)
  return account
}

async function deleteCookieSession(tx: Pick<AuthTx, 'execute'>, hash: string | null) {
  if (hash) await tx.execute(sql`delete from public.sessions where token_hash = ${hash}`)
}

async function deleteCookieChallenge(tx: Pick<AuthTx, 'execute'>, hash: string | null) {
  if (hash) await tx.execute(sql`delete from public.admin_mfa_challenges where token_hash = ${hash}`)
}

async function revokeAccountSessions(tx: AuthTx, userId: string) {
  await tx.execute(sql`delete from public.sessions where user_id = ${userId}`)
}

async function clearAttempts(tx: AuthTx, userId: string) {
  await tx.execute(sql`delete from public.admin_mfa_attempts where user_id = ${userId}`)
}

async function issueSession(tx: AuthTx, account: Account, proof: 'password' | 'mfa'): Promise<NewSession> {
  const token = generateToken()
  const hash = hashToken(token)
  const expiresAt = new Date(Date.now() + (isAdminRole(account.role) ? ADMIN_TTL_MS : VOLUNTEER_TTL_MS))
  await tx.execute(sql`delete from public.sessions where expires_at <= clock_timestamp() and user_id = ${account.id}`)
  await tx.execute(sql`insert into public.sessions (user_id, token_hash, expires_at) values (${account.id}, ${hash}, ${expiresAt})`)
  if (isAdminRole(account.role)) {
    await tx.execute(sql`
      insert into public.admin_mfa_sessions (token_hash, role, method) values (${hash}, ${account.role}, ${proof})
    `)
  }
  await tx.execute(sql`update public.users set last_login_at = clock_timestamp() where id = ${account.id}`)
  return { token, expiresAt }
}

function setSessionCookie(store: CookieStore, session: NewSession) {
  store.delete(CHALLENGE_COOKIE)
  store.set(SESSION_COOKIE, session.token, {
    httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax',
    expires: session.expiresAt, path: '/',
  })
}

function setChallengeCookie(store: CookieStore, token: string) {
  store.delete(SESSION_COOKIE)
  store.set(CHALLENGE_COOKIE, token, {
    httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict',
    maxAge: CHALLENGE_TTL_SECONDS, path: '/',
  })
}

function sessionHash(store: CookieStore) {
  return tokenHash(store.get(SESSION_COOKIE)?.value)
}

function challengeHash(store: CookieStore) {
  return tokenHash(store.get(CHALLENGE_COOKIE)?.value)
}

function adminDestination(value: string) {
  const path = safeRedirect(value.slice(0, 2048), '/admin')
  return /^\/sign-in(?:[/?#]|$)/.test(path) ? '/admin' : path
}

/** Credential activation and reset may auto-sign-in volunteers only. */
export async function createSession(userId: string, expectedPasswordHash: string): Promise<boolean> {
  const store = await cookies()
  const session = await db.transaction(async (tx) => {
    const account = await lockAccount(tx, userId)
    if (!account || account.role !== 'volunteer' || account.password_hash !== expectedPasswordHash) return null
    await deleteCookieSession(tx, sessionHash(store))
    await deleteCookieChallenge(tx, challengeHash(store))
    return issueSession(tx, account, 'password')
  })
  if (!session) return false
  setSessionCookie(store, session)
  return true
}

/** The caller already checked the password; the locked hash comparison fences
 * password resets and account changes between verification and session issue. */
export async function beginPasswordSignIn(userId: string, verifiedPasswordHash: string, next: string) {
  const store = await cookies()
  try {
    const result = await db.transaction(async (tx) => {
      const account = await lockAccount(tx, userId)
      if (!account || account.password_hash !== verifiedPasswordHash) return { status: 'invalid' } as const
      if (isAdminRole(account.role)) {
        const config = mfaConfiguration()
        if (config.health === 'unavailable') return { status: 'unavailable' } as const
        const factor = await getFactor(userId, tx)
        if (factor && !openSeed(factor.encrypted_seed, userId)) return { status: 'unavailable' } as const
        if (config.required || factor) {
          const token = await writeChallenge(tx, userId, factor ? 'verify' : 'enroll', adminDestination(next))
          if (!token) return { status: 'replacement-pending' } as const
          await deleteCookieSession(tx, sessionHash(store))
          await deleteCookieChallenge(tx, challengeHash(store))
          return { status: 'challenge', token } as const
        }
      }
      await deleteCookieSession(tx, sessionHash(store))
      await deleteCookieChallenge(tx, challengeHash(store))
      const session = await issueSession(tx, account, 'password')
      return { status: 'signed-in', session } as const
    })
    if (result.status === 'challenge') setChallengeCookie(store, result.token)
    if (result.status === 'signed-in') setSessionCookie(store, result.session)
    return result.status
  } catch {
    // Do not surface or log a driver error with auth SQL parameters.
    return 'unavailable' as const
  }
}

export type PendingMfa =
  | { status: 'ready'; purpose: ChallengePurpose; setupKey?: string }
  | { status: 'expired' | 'unavailable' }

export async function getPendingAdminMfa(): Promise<PendingMfa> {
  const hash = challengeHash(await cookies())
  if (!hash) return { status: 'expired' }
  try {
    const challenge = await readChallenge(hash)
    if (!challenge) return { status: 'expired' }
    const config = mfaConfiguration()
    if (config.health === 'unavailable' || !config.key) return { status: 'unavailable' }
    if (challenge.purpose === 'enroll' && !config.required) return { status: 'expired' }
    if (challenge.purpose === 'verify') {
      const factor = await getFactor(challenge.user_id)
      return factor && openSeed(factor.encrypted_seed, challenge.user_id)
        ? { status: 'ready', purpose: 'verify' } : { status: 'unavailable' }
    }
    const seed = challenge.pending_secret && openSeed(challenge.pending_secret, challenge.user_id)
    return seed ? { status: 'ready', purpose: challenge.purpose, setupKey: base32(seed) } : { status: 'unavailable' }
  } catch {
    return { status: 'unavailable' }
  }
}

export type FinishMfa =
  | { status: 'signed-in'; next: string; recoveryCodes?: string[] }
  | { status: 'expired' | 'invalid' | 'limited' | 'replacement' | 'unavailable' }

export async function finishAdminMfa(kind: CodeKind, input: string): Promise<FinishMfa> {
  const store = await cookies()
  const hash = challengeHash(store)
  if (!hash) return { status: 'expired' }
  try {
    const result = await db.transaction(async (tx) => {
      const userId = await challengeUserId(tx, hash)
      if (!userId) return { status: 'expired' } as const
      // The same lock serializes sign-in, role/password changes and all factor updates.
      const account = await lockAccount(tx, userId)
      if (!account || !isAdminRole(account.role)) return { status: 'expired' } as const
      const challenge = await readChallenge(hash, tx)
      if (!challenge) return { status: 'expired' } as const
      const config = mfaConfiguration()
      if (config.health === 'unavailable' || !config.key) return { status: 'unavailable' } as const
      const factor = await getFactor(userId, tx)
      if (challenge.purpose === 'enroll' ? (factor || !config.required) : !factor) return { status: 'expired' } as const
      if (!await reserveVerification(tx, userId, hash)) return { status: 'limited' } as const
      const next = adminDestination(challenge.next_path)
      let recoveryCodes: string[] | undefined
      if (challenge.purpose === 'verify' && factor) {
        const seed = openSeed(factor.encrypted_seed, userId)
        if (!seed) return { status: 'unavailable' } as const
        if (kind === 'recovery') {
          if (!await takeRecoveryCode(tx, userId, input)) return { status: 'invalid' } as const
          await revokeAccountSessions(tx, userId)
          await clearAttempts(tx, userId)
          // Recovery is not a reusable or full sign-in. A replacement challenge
          // has a fresh token/secret and cannot be used to access admin data.
          const token = await writeChallenge(tx, userId, 'replace', next)
          if (!token) throw new Error('Could not start authenticator replacement')
          return { status: 'replacement', token } as const
        }
        if (!await takeAuthenticatorCode(tx, userId, factor.last_step, seed, input)) return { status: 'invalid' } as const
      } else {
        if (kind !== 'totp' || !challenge.pending_secret) return { status: 'invalid' } as const
        const seed = openSeed(challenge.pending_secret, userId)
        if (!seed) return { status: 'unavailable' } as const
        const codes = await installFactor(tx, userId, challenge.pending_secret, seed, input)
        if (!codes) return { status: 'invalid' } as const
        recoveryCodes = codes
        await revokeAccountSessions(tx, userId)
      }
      await deleteCookieChallenge(tx, hash)
      await deleteCookieSession(tx, sessionHash(store))
      await clearAttempts(tx, userId)
      const session = await issueSession(tx, account, 'mfa')
      return { status: 'signed-in', session, next, recoveryCodes } as const
    })
    if (result.status === 'replacement') setChallengeCookie(store, result.token)
    if (result.status === 'signed-in') {
      setSessionCookie(store, result.session)
      return { status: result.status, next: result.next, recoveryCodes: result.recoveryCodes }
    }
    if (result.status === 'expired') store.delete(CHALLENGE_COOKIE)
    return { status: result.status }
  } catch {
    return { status: 'unavailable' }
  }
}

/** This guard is used by every admin page, action and API via getSessionUser. */
async function adminSession(
  token: string, userId: string, role: SessionUser['role'], conn: Pick<AuthTx, 'execute'> = db,
) {
  const { rows: [row] } = await conn.execute<{ encrypted_seed: string | null; method: 'password' | 'mfa' }>(sql`
    select f.encrypted_seed, m.method
    from public.sessions s join public.users u on u.id = s.user_id
    left join public.admin_mfa_factors f on f.user_id = u.id
    join public.admin_mfa_sessions m on m.token_hash = s.token_hash and m.role = u.role
    where s.token_hash = ${token} and s.user_id = ${userId} and u.role = ${role}
      and s.expires_at > clock_timestamp() and u.is_active
  `)
  if (!row) return null
  const config = mfaConfiguration()
  if (config.health === 'unavailable') return null
  if (!row.encrypted_seed) return !config.required && row.method === 'password' ? { enrolled: false } : null
  if (row.method !== 'mfa' || !openSeed(row.encrypted_seed, userId)) return null
  return { enrolled: true }
}

/** Re-read current credentials/role on every request; never cache this result. */
export async function getSessionUser(): Promise<SessionUser | null> {
  const hash = sessionHash(await cookies())
  if (!hash) return null
  const { rows: [user] } = await db.execute<SessionUser>(sql`
    select u.id as "userId", u.username, u.role, u.volunteer_id as "volunteerId",
      v.first_name as "firstName", v.last_name as "lastName", coalesce(v.email, u.email) as email
    from public.sessions s join public.users u on u.id = s.user_id
    left join public.volunteers v on v.id = u.volunteer_id
    where s.token_hash = ${hash} and s.expires_at > clock_timestamp() and u.is_active
  `)
  if (!user || user.role === 'volunteer') return user ?? null
  if (!isAdminRole(user.role)) return null
  try {
    return await adminSession(hash, user.userId, user.role) ? user : null
  } catch {
    // A missing migration or unreadable MFA store never grants admin access.
    return null
  }
}

export async function destroySession(): Promise<void> {
  const store = await cookies()
  try {
    await deleteCookieSession(db, sessionHash(store))
    await deleteCookieChallenge(db, challengeHash(store))
  } finally {
    store.delete(SESSION_COOKIE)
    store.delete(CHALLENGE_COOKIE)
  }
}

export async function cancelAdminMfa(): Promise<void> {
  const store = await cookies()
  try {
    await deleteCookieChallenge(db, challengeHash(store))
  } finally {
    store.delete(CHALLENGE_COOKIE)
  }
}

export async function getAdminSecurityStatus() {
  const user = await getSessionUser()
  if (!user || !isAdminRole(user.role)) return { status: 'unauthorized' } as const
  const hash = sessionHash(await cookies())
  if (!hash) return { status: 'unauthorized' } as const
  try {
    const access = await adminSession(hash, user.userId, user.role)
    if (!access) return { status: 'unavailable' } as const
    if (!access.enrolled) return { status: 'disabled' } as const
    const { rows: [row] } = await db.execute<{ count: number }>(sql`
      select count(*)::int as count from public.admin_mfa_recovery_codes where user_id = ${user.userId}
    `)
    return { status: 'ready', remainingCodes: row?.count ?? 0, required: mfaConfiguration().required } as const
  } catch {
    return { status: 'unavailable' } as const
  }
}

/** Fresh password + authenticator proof; neither a legacy cookie nor a pending
 * challenge can revoke sessions or replace an established factor here. */
export async function changeAdminSecurity(intent: 'replace' | 'revoke', password: string, code: string) {
  const user = await getSessionUser()
  const store = await cookies()
  const hash = sessionHash(store)
  if (!hash || !user || !isAdminRole(user.role)) return 'expired' as const
  if (password.length > 256 || code.length > 32) return 'invalid' as const
  try {
    const result = await db.transaction(async (tx) => {
      const account = await lockAccount(tx, user.userId)
      if (!account || !isAdminRole(account.role)) return { status: 'expired' } as const
      if (!(await adminSession(hash, account.id, account.role, tx))?.enrolled) return { status: 'expired' } as const
      if (!await reserveVerification(tx, account.id)) return { status: 'limited' } as const
      const factor = await getFactor(account.id, tx)
      const seed = factor && openSeed(factor.encrypted_seed, account.id)
      if (!factor || !seed) return { status: 'unavailable' } as const
      if (!await verifyPassword(password, account.password_hash) ||
        !await takeAuthenticatorCode(tx, account.id, factor.last_step, seed, code)) return { status: 'invalid' } as const
      await revokeAccountSessions(tx, account.id)
      await clearAttempts(tx, account.id)
      if (intent === 'replace') {
        const token = await writeChallenge(tx, account.id, 'replace', '/account/security')
        if (!token) throw new Error('Could not start authenticator replacement')
        return { status: 'replacement', token } as const
      }
      await tx.execute(sql`delete from public.admin_mfa_challenges where user_id = ${account.id}`)
      return { status: 'revoked' } as const
    })
    if (result.status === 'replacement') setChallengeCookie(store, result.token)
    if (result.status === 'revoked') {
      store.delete(CHALLENGE_COOKIE)
      store.delete(SESSION_COOKIE)
    }
    return result.status
  } catch {
    return 'unavailable' as const
  }
}
