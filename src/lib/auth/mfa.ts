import 'server-only'

import { sql } from 'drizzle-orm'

import { db } from '@/lib/db'

import {
  decryptSeed, encryptSeed, generateRecoveryCodes, matchTotp,
  mfaConfiguration, newSeed, recoveryCodeHash,
} from './mfa-crypto'
import { generateToken, hashToken } from './password'

export type AuthTx = Parameters<Parameters<typeof db.transaction>[0]>[0]
export type ChallengePurpose = 'verify' | 'enroll' | 'replace'
export type CodeKind = 'totp' | 'recovery'
export type Factor = { encrypted_seed: string; last_step: string }
export type Challenge = {
  user_id: string
  username: string
  purpose: ChallengePurpose
  pending_secret: string | null
  next_path: string
}
export const CHALLENGE_TTL_SECONDS = 600

export function tokenHash(token: string | undefined): string | null {
  return token && /^[A-Za-z0-9_-]{43}$/.test(token) ? hashToken(token) : null
}

export function openSeed(encrypted: string, userId: string): Buffer | null {
  const { health, key } = mfaConfiguration()
  if (health === 'unavailable' || !key) return null
  try {
    return decryptSeed(encrypted, key, userId)
  } catch {
    return null
  }
}

export async function getFactor(userId: string, conn: Pick<AuthTx, 'execute'> = db) {
  const { rows: [factor] } = await conn.execute<Factor>(sql`
    select encrypted_seed, last_step from public.admin_mfa_factors where user_id = ${userId}
  `)
  return factor
}

// The caller holds the users row lock. There is at most one pending challenge
// per account. A password-only login cannot replace a proven recovery flow.
export async function writeChallenge(tx: AuthTx, userId: string, purpose: ChallengePurpose, next: string) {
  const { key, health } = mfaConfiguration()
  if (!key || health === 'unavailable') throw new Error('Authenticator unavailable')
  const token = generateToken()
  const encrypted = purpose === 'verify' ? null : encryptSeed(newSeed(), key, userId)
  const result = await tx.execute(sql`
    insert into public.admin_mfa_challenges (user_id, token_hash, purpose, pending_secret, next_path, expires_at)
    values (${userId}, ${hashToken(token)}, ${purpose}, ${encrypted}, ${next}, clock_timestamp() + make_interval(secs => ${CHALLENGE_TTL_SECONDS}))
    on conflict (user_id) do update set token_hash = excluded.token_hash, purpose = excluded.purpose,
      pending_secret = excluded.pending_secret, next_path = excluded.next_path,
      expires_at = excluded.expires_at, attempts = 0
    where excluded.purpose = 'replace' or admin_mfa_challenges.purpose <> 'replace'
      or admin_mfa_challenges.expires_at <= clock_timestamp()
    returning user_id
  `)
  return result.rowCount === 1 ? token : null
}

export async function readChallenge(hash: string, conn: Pick<AuthTx, 'execute'> = db) {
  const { rows: [challenge] } = await conn.execute<Challenge>(sql`
    select c.user_id, c.purpose, c.pending_secret, c.next_path, u.username
    from public.admin_mfa_challenges c join public.users u on u.id = c.user_id
    where c.token_hash = ${hash} and c.expires_at > clock_timestamp()
      and u.is_active and u.role in ('owner', 'super', 'captain')
  `)
  return challenge
}

export async function challengeUserId(tx: AuthTx, hash: string) {
  const { rows: [row] } = await tx.execute<{ user_id: string }>(sql`
    select user_id from public.admin_mfa_challenges where token_hash = ${hash}
  `)
  return row?.user_id
}

export async function reserveVerification(tx: AuthTx, userId: string, hash?: string): Promise<boolean> {
  if (hash) {
    const result = await tx.execute(sql`
      update public.admin_mfa_challenges set attempts = attempts + 1
      where token_hash = ${hash} and expires_at > clock_timestamp() and attempts < 5
      returning attempts
    `)
    if (result.rowCount !== 1) return false
  }
  const result = await tx.execute(sql`
    insert into public.admin_mfa_attempts (user_id, window_started_at, attempts)
    values (${userId}, statement_timestamp(), 1)
    on conflict (user_id) do update set
      window_started_at = case when admin_mfa_attempts.window_started_at <= statement_timestamp() - interval '15 minutes'
        then statement_timestamp() else admin_mfa_attempts.window_started_at end,
      attempts = case when admin_mfa_attempts.window_started_at <= statement_timestamp() - interval '15 minutes'
        then 1 else admin_mfa_attempts.attempts + 1 end
    where admin_mfa_attempts.window_started_at <= statement_timestamp() - interval '15 minutes'
      or admin_mfa_attempts.attempts < 10
    returning attempts
  `)
  return result.rowCount === 1
}

export async function takeRecoveryCode(tx: AuthTx, userId: string, input: string) {
  const hash = recoveryCodeHash(input)
  if (!hash) return false
  const result = await tx.execute(sql`
    delete from public.admin_mfa_recovery_codes where user_id = ${userId} and code_hash = ${hash} returning user_id
  `)
  return result.rowCount === 1
}

export async function takeAuthenticatorCode(tx: AuthTx, userId: string, lastStep: string, seed: Buffer, input: string) {
  const step = matchTotp(seed, input, Date.now(), Number(lastStep))
  if (step === null) return false
  const result = await tx.execute(sql`
    update public.admin_mfa_factors set last_step = ${step}
    where user_id = ${userId} and last_step < ${step} returning user_id
  `)
  return result.rowCount === 1
}

// The account lock establishes whether this is a first enrollment or a
// replacement. Every verifier for the account observes the same replay state.
export async function installFactor(tx: AuthTx, userId: string, encrypted: string, seed: Buffer, input: string) {
  const step = matchTotp(seed, input, Date.now(), null)
  if (step === null) return null
  await tx.execute(sql`
    insert into public.admin_mfa_factors (user_id, encrypted_seed, last_step)
    values (${userId}, ${encrypted}, ${step}) on conflict (user_id) do update
    set encrypted_seed = excluded.encrypted_seed, last_step = excluded.last_step, enrolled_at = now()
  `)
  await tx.execute(sql`delete from public.admin_mfa_recovery_codes where user_id = ${userId}`)
  const codes = generateRecoveryCodes()
  for (const code of codes) {
    await tx.execute(sql`
      insert into public.admin_mfa_recovery_codes (user_id, code_hash) values (${userId}, ${recoveryCodeHash(code)})
    `)
  }
  return codes
}
