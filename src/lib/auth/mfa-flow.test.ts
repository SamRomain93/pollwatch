import { PgDialect } from 'drizzle-orm/pg-core'
import { beforeEach, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => ({ execute: vi.fn(), cookies: new Map<string, string>() }))
vi.mock('@/lib/db', () => ({ db: {
  execute: mock.execute,
  transaction: async (run: (tx: unknown) => unknown) => run({ execute: mock.execute }),
} }))
vi.mock('next/headers', () => ({ cookies: async () => ({
  get: (key: string) => mock.cookies.has(key) ? { value: mock.cookies.get(key) } : undefined,
  set: (key: string, value: string) => mock.cookies.set(key, value),
  delete: (key: string) => mock.cookies.delete(key),
}) }))

import { decryptSeed, mfaConfiguration, totp } from './mfa-crypto'
import { hashToken } from './password'
import * as session from './session'

const userId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const key = Buffer.alloc(32, 17)
const pg = new PgDialect()
let role: 'owner' | 'captain' | 'volunteer'
let passwordHash: string
let factor: { encrypted_seed: string; last_step: string } | undefined
let challenge: { user_id: string; token_hash: string; purpose: string; pending_secret: string | null; next_path: string; attempts: number; expires_at: number } | undefined
let active: Map<string, { role: string; method: string } | null>
let recovery: Set<string>
let attempts = 0
let clock = 1_800_000_000_000

beforeEach(() => {
  vi.restoreAllMocks()
  vi.spyOn(Date, 'now').mockImplementation(() => clock)
  vi.stubEnv('ADMIN_MFA_REQUIRED', '1')
  vi.stubEnv('ADMIN_MFA_ENCRYPTION_KEY', key.toString('base64url'))
  mock.cookies.clear()
  role = 'owner'
  passwordHash = 'synthetic-password-hash'
  factor = undefined
  challenge = undefined
  active = new Map()
  recovery = new Set()
  clock = 1_800_000_000_000
  attempts = 0
  mock.execute.mockImplementation(async (statement) => {
    const { sql, params: p } = pg.sqlToQuery(statement)
    const s = sql.replace(/\s+/g, ' ').trim()
    const result = (rows: unknown[]) => ({ rows, rowCount: rows.length })
    if (s.startsWith('select u.id, u.role, u.username, u.password_hash')) return result([{ id: userId, username: 'fixture', role, password_hash: passwordHash }])
    if (s.startsWith('select encrypted_seed, last_step')) return result(factor ? [factor] : [])
    if (s.startsWith('insert into public.admin_mfa_challenges')) {
      if (s.includes("where excluded.purpose = 'replace'") && challenge?.purpose === 'replace' && challenge.expires_at > clock && p[2] !== 'replace') return result([])
      challenge = { user_id: String(p[0]), token_hash: String(p[1]), purpose: String(p[2]), pending_secret: p[3] === null ? null : String(p[3]), next_path: String(p[4]), attempts: 0, expires_at: clock + 600_000 }
      return result([{ user_id: userId }])
    }
    if (s.startsWith('select user_id from public.admin_mfa_challenges')) return result(challenge && challenge.token_hash === p[0] ? [{ user_id: userId }] : [])
    if (s.startsWith('select c.user_id, c.purpose')) return result(challenge && challenge.token_hash === p[0] && challenge.expires_at > clock && role !== 'volunteer' ? [{ ...challenge, username: 'fixture' }] : [])
    if (s.startsWith('insert into public.admin_mfa_attempts')) return result(attempts < 10 ? [{ attempts: ++attempts }] : [])
    if (s.startsWith('update public.admin_mfa_challenges set attempts')) return result(challenge && challenge.attempts < 5 ? [{ attempts: ++challenge.attempts }] : [])
    if (s.startsWith('insert into public.admin_mfa_factors')) {
      factor = { encrypted_seed: String(p[1]), last_step: String(p[2]) }
      return result([])
    }
    if (s.startsWith('update public.admin_mfa_factors set last_step')) {
      if (factor && Number(p[0]) > Number(factor.last_step)) {
        factor.last_step = String(p[0]); return result([{ user_id: userId }])
      }
      return result([])
    }
    if (s.startsWith('delete from public.admin_mfa_recovery_codes') && s.includes('code_hash =')) {
      return result(recovery.delete(String(p[1])) ? [{ user_id: userId }] : [])
    }
    if (s.startsWith('delete from public.admin_mfa_recovery_codes')) { recovery.clear(); return result([]) }
    if (s.startsWith('insert into public.admin_mfa_recovery_codes')) { recovery.add(String(p[1])); return result([]) }
    if (s.startsWith('delete from public.admin_mfa_challenges')) {
      if (challenge && (p[0] === challenge.token_hash || p[0] === userId)) challenge = undefined
      return result([])
    }
    if (s.startsWith('delete from public.admin_mfa_attempts')) { attempts = 0; return result([]) }
    if (s.startsWith('delete from public.sessions where user_id')) { active.clear(); return result([]) }
    if (s.startsWith('delete from public.sessions where token_hash')) { active.delete(String(p[0])); return result([]) }
    if (s.startsWith('delete from public.sessions where expires_at')) return result([])
    if (s.startsWith('insert into public.sessions')) { active.set(String(p[1]), null); return result([]) }
    if (s.startsWith('insert into public.admin_mfa_sessions')) { active.set(String(p[0]), { role: String(p[1]), method: String(p[2]) }); return result([]) }
    if (s.startsWith('update public.users set last_login_at')) return result([])
    if (s.startsWith('select u.id as "userId"')) return result(active.has(String(p[0])) ? [{ userId, username: 'fixture', role, volunteerId: null, firstName: null, lastName: null, email: null }] : [])
    if (s.startsWith('select f.encrypted_seed, m.method')) {
      const grant = active.get(String(p[0]))
      return result(grant?.role === role ? [{ encrypted_seed: factor?.encrypted_seed ?? null, method: grant.method }] : [])
    }
    throw new Error(`Unexpected SQL: ${s}`)
  })
})

async function begin() {
  return session.beginPasswordSignIn(userId, passwordHash, '/admin/exports')
}

function pendingCode() {
  const seed = decryptSeed(challenge!.pending_secret!, mfaConfiguration().key!, userId)
  return totp(seed, Math.floor(clock / 30_000))
}

async function enroll() {
  expect(await begin()).toBe('challenge')
  const completed = await session.finishAdminMfa('totp', pendingCode())
  expect(completed.status).toBe('signed-in')
  if (completed.status !== 'signed-in') throw new Error('fixture enrollment failed')
  return completed
}

it('enrolls only through a short-lived cookie, then issues a fresh verified session', async () => {
  expect(await begin()).toBe('challenge')
  expect(mock.cookies.has(session.SESSION_COOKIE)).toBe(false)
  expect(await session.getSessionUser()).toBeNull()
  const setup = await session.getPendingAdminMfa()
  expect(setup).toMatchObject({ status: 'ready', purpose: 'enroll', setupKey: expect.stringMatching(/^[A-Z2-7]{32}$/) })
  expect(challenge?.pending_secret).not.toContain('setupKey')
  const challengeCookie = mock.cookies.get('pw_admin_challenge')!
  expect(challenge?.token_hash).toBe(hashToken(challengeCookie))
  const verified = await session.finishAdminMfa('totp', pendingCode())
  expect(verified).toMatchObject({ status: 'signed-in', next: '/admin/exports', recoveryCodes: expect.any(Array) })
  expect(mock.cookies.has('pw_admin_challenge')).toBe(false)
  expect(await session.getSessionUser()).toMatchObject({ role: 'owner' })
  mock.cookies.set('pw_admin_challenge', challengeCookie)
  expect(await session.finishAdminMfa('totp', '123456')).toEqual({ status: 'expired' })
})

it('rejects replay of the last accepted authenticator step on a new challenge', async () => {
  await enroll()
  const seed = decryptSeed(factor!.encrypted_seed, key, userId)
  const code = totp(seed, Math.floor(clock / 30_000))
  expect(await begin()).toBe('challenge')
  expect(await session.finishAdminMfa('totp', code)).toEqual({ status: 'invalid' })
  expect(await session.getSessionUser()).toBeNull()
  clock += 30_000
  expect(await session.finishAdminMfa('totp', totp(seed, Math.floor(clock / 30_000)))).toMatchObject({ status: 'signed-in' })
})

it('consumes recovery once; only confirming a new authenticator restores access', async () => {
  const { recoveryCodes } = await enroll()
  const oldSession = mock.cookies.get(session.SESSION_COOKIE)!
  const oldSeed = factor?.encrypted_seed
  expect(await begin()).toBe('challenge')
  expect(await session.finishAdminMfa('recovery', recoveryCodes![0])).toEqual({ status: 'replacement' })
  expect(await session.getSessionUser()).toBeNull()
  expect(active.has(hashToken(oldSession))).toBe(false)
  expect(factor?.encrypted_seed).toBe(oldSeed)
  expect(recovery.size).toBe(9)
  expect(await session.finishAdminMfa('recovery', recoveryCodes![0])).toEqual({ status: 'invalid' })
  expect(await session.finishAdminMfa('totp', pendingCode())).toMatchObject({ status: 'signed-in' })
  expect(factor?.encrypted_seed).not.toBe(oldSeed)
  expect(recovery.size).toBe(10)
  expect(await begin()).toBe('challenge')
  expect(await session.finishAdminMfa('recovery', recoveryCodes![0])).toEqual({ status: 'invalid' })
})

it('does not let a separate password-only login cancel a proven recovery replacement', async () => {
  const { recoveryCodes } = await enroll()
  expect(await begin()).toBe('challenge')
  expect(await session.finishAdminMfa('recovery', recoveryCodes![0])).toEqual({ status: 'replacement' })
  const recoveringBrowser = mock.cookies.get('pw_admin_challenge')!
  mock.cookies.clear()
  expect(await begin()).toBe('replacement-pending')
  expect(mock.cookies.has('pw_admin_challenge')).toBe(false)
  mock.cookies.set('pw_admin_challenge', recoveringBrowser)
  expect(await session.finishAdminMfa('totp', pendingCode())).toMatchObject({ status: 'signed-in' })
})

it('throttles new challenges against the same administrator account', async () => {
  expect(await begin()).toBe('challenge')
  for (let i = 0; i < 5; i++) expect(await session.finishAdminMfa('totp', 'bad')).toEqual({ status: 'invalid' })
  expect(await session.finishAdminMfa('totp', pendingCode())).toEqual({ status: 'limited' })
  expect(await begin()).toBe('challenge')
  for (let i = 0; i < 5; i++) expect(await session.finishAdminMfa('totp', 'bad')).toEqual({ status: 'invalid' })
  expect(await begin()).toBe('challenge')
  expect(await session.finishAdminMfa('totp', pendingCode())).toEqual({ status: 'limited' })
})

it('rejects expired or demoted pending challenges', async () => {
  expect(await begin()).toBe('challenge')
  const code = pendingCode()
  clock += 601_000
  expect(await session.finishAdminMfa('totp', code)).toEqual({ status: 'expired' })
  expect(await begin()).toBe('challenge')
  role = 'volunteer'
  expect(await session.finishAdminMfa('totp', pendingCode())).toEqual({ status: 'expired' })
})

it('never upgrades a volunteer cookie when promoted and preserves volunteer login when MFA is unavailable', async () => {
  role = 'volunteer'
  vi.stubEnv('ADMIN_MFA_ENCRYPTION_KEY', '')
  expect(await begin()).toBe('signed-in')
  expect(await session.getSessionUser()).toMatchObject({ role: 'volunteer' })
  role = 'captain'
  expect(await session.getSessionUser()).toBeNull()
  expect(await begin()).toBe('unavailable')
  expect(await session.createSession(userId, passwordHash)).toBe(false)
})

it('requires an explicit administrator grant even when mandatory enrollment is disabled', async () => {
  role = 'volunteer'
  vi.stubEnv('ADMIN_MFA_REQUIRED', '0')
  expect(await begin()).toBe('signed-in')
  // Deliberately do not simulate the revocation trigger: the read gate must
  // itself distinguish a volunteer session from a password-only admin grant.
  role = 'captain'
  expect(await session.getSessionUser()).toBeNull()
  expect(await begin()).toBe('signed-in')
  expect(await session.getSessionUser()).toMatchObject({ role: 'captain' })
})

it('rejects stale password proofs and never accepts a password-only existing admin session after enablement', async () => {
  vi.stubEnv('ADMIN_MFA_REQUIRED', '0')
  expect(await begin()).toBe('signed-in')
  const before = mock.cookies.get(session.SESSION_COOKIE)!
  expect(await session.getSessionUser()).toMatchObject({ role: 'owner' })
  vi.stubEnv('ADMIN_MFA_REQUIRED', '1')
  expect(await session.getSessionUser()).toBeNull()
  expect(mock.cookies.get(session.SESSION_COOKIE)).toBe(before)
  expect(await session.beginPasswordSignIn(userId, 'old-hash', '/admin')).toBe('invalid')
})

it('keeps an enrolled administrator protected when mandatory enrollment is disabled', async () => {
  await enroll()
  vi.stubEnv('ADMIN_MFA_REQUIRED', '0')
  expect(await begin()).toBe('challenge')
  vi.stubEnv('ADMIN_MFA_ENCRYPTION_KEY', Buffer.alloc(32, 91).toString('base64url'))
  expect(await begin()).toBe('unavailable')
})
