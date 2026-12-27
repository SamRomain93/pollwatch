import 'server-only'

import { z } from 'zod'
import { parseBrandFields } from '../brand/profile'
import { hashPassword, hashToken, safeEqual } from '../auth/password'
import { configuredSiteUrl } from '../db/marketplace'
import { INSTALL_LOCK, readSchemaStatus, type DatabaseClient, type Migration } from './migrations'

const TOKEN_FORMAT = /^[A-Za-z0-9_-]{43,128}$/

function setupKey(env: NodeJS.ProcessEnv) {
  const key = env.SETUP_TOKEN
  // Length is a validation floor, not an entropy test. Operators must generate a random secret.
  return key && TOKEN_FORMAT.test(key) && new Set(key).size >= 8 ? key : null
}

export function hasSetupToken(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(setupKey(env))
}

export function validateSetupToken(
  candidate: unknown,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const key = setupKey(env)
  return Boolean(
    key &&
    typeof candidate === 'string' &&
    TOKEN_FORMAT.test(candidate) &&
    safeEqual(hashToken(key), hashToken(candidate)),
  )
}

export function setupOrigin(
  value: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const configured =
    configuredSiteUrl(value, env) || (env.NODE_ENV === 'development' ? 'http://localhost:3000' : '')
  if (!URL.canParse(configured)) return null
  const url = new URL(configured)
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== '/' ||
    !(
      url.protocol === 'https:' ||
      (env.NODE_ENV === 'development' && loopback && url.protocol === 'http:')
    )
  )
    return null
  return url.origin
}

export function isSetupOrigin(
  origin: string | null,
  configured: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return origin !== null && origin === setupOrigin(configured, env)
}

const ownerInput = z
  .object({
    username: z
      .string()
      .trim()
      .regex(/^[a-zA-Z0-9._-]{4,32}$/)
      .toLowerCase(),
    email: z.union([z.string().trim().toLowerCase().pipe(z.email().max(160)), z.literal('')]),
    password: z
      .string()
      .min(12)
      .max(72)
      .refine((value) => Buffer.byteLength(value, 'utf8') <= 72 && !value.includes('\0')),
    confirmPassword: z.string().max(72),
  })
  .refine(({ password, confirmPassword }) => password === confirmPassword)

type LaunchProfile = { name: string; jurisdiction: string; state: string; email: string }
export type OwnerInput = { username: string; email: string | null; password: string; profile: LaunchProfile }
export function readOwnerInput(form: FormData): OwnerInput | null {
  const parsed = ownerInput.safeParse({
    username: form.get('username'),
    email: form.get('email') ?? '',
    password: form.get('password'),
    confirmPassword: form.get('confirmPassword'),
  })
  if (!parsed.success) return null
  const { username, email, password } = parsed.data
  // Do not treat the owner's private recovery mailbox as a public contact.
  const brand = parseBrandFields({
    name: form.get('organization'), jurisdiction: form.get('jurisdiction'),
    state: form.get('state'), email: form.get('publicEmail'),
  })
  if (!brand.ok) return null
  const { name, jurisdiction, state, email: publicEmail } = brand.values
  if (!name || !jurisdiction || !state || !publicEmail || !z.email().safeParse(publicEmail).success) return null
  return { username, email: email || null, password, profile: { name, jurisdiction, state, email: publicEmail } }
}

export async function hasAccounts(client: DatabaseClient): Promise<boolean> {
  const {
    rows: [row],
  } = await client.query<{ present: boolean }>(
    'SELECT EXISTS (SELECT 1 FROM public.users) AS present',
  )
  if (typeof row?.present !== 'boolean') throw new Error('Unverified account status')
  return row.present
}

// Internal only. The sign-in transaction rechecks this hash before issuing a challenge or session.
export type OwnerClaim =
  { kind: 'created'; userId: string; passwordHash: string } | { kind: 'closed' | 'unavailable' }

export async function claimFirstOwner(
  client: DatabaseClient,
  migrations: Migration[],
  input: OwnerInput,
): Promise<OwnerClaim> {
  try {
    // Do bcrypt before opening the transaction, but only after the caller validates the secret.
    const passwordHash = await hashPassword(input.password)
    await client.query('BEGIN ISOLATION LEVEL READ COMMITTED')
    await client.query("SET LOCAL lock_timeout = '10s'")
    await client.query('SET LOCAL row_security = off')
    await client.query(INSTALL_LOCK)
    const schema = await readSchemaStatus(client, migrations)
    if (schema.kind !== 'ready' || schema.bootstrap !== 'pending') {
      await client.query('ROLLBACK')
      return { kind: schema.kind === 'unavailable' ? 'unavailable' : 'closed' }
    }
    // Advisory locking coordinates this installer. The table lock also excludes
    // INSERT/UPDATE/DELETE from sign-up, legacy CLI and other account writers.
    await client.query('LOCK TABLE public.users IN SHARE ROW EXCLUSIVE MODE')
    if (await hasAccounts(client)) {
      await client.query('ROLLBACK')
      return { kind: 'closed' }
    }
    const {
      rows: [owner],
    } = await client.query<{ id: string }>(
      `INSERT INTO public.users (username, password_hash, email, role, is_active)
       VALUES ($1, $2, $3, 'owner', true) RETURNING id`,
      [input.username, passwordHash, input.email],
    )
    if (!owner?.id) throw new Error('Unverified owner insert')
    await client.query(
      `INSERT INTO public.site_content (key, value, updated_by)
       VALUES ('brand.profile.v1', $1, $2)`,
      [JSON.stringify(input.profile), owner.id],
    )
    const {
      rows: [finished],
    } = await client.query<{ singleton: boolean }>(
      `UPDATE drizzle.pollwatcher_installation SET bootstrap = 'complete'
       WHERE singleton AND bootstrap = 'pending' RETURNING singleton`,
    )
    if (!owner?.id || finished?.singleton !== true) throw new Error('Unverified owner claim')
    await client.query('COMMIT')
    return { kind: 'created', userId: owner.id, passwordHash }
  } catch {
    await client.query('ROLLBACK').catch(() => undefined)
    return { kind: 'unavailable' }
  }
}
