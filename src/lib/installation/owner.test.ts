import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DatabaseClient } from './migrations'

const token = 'abcdefghijkl0123456789012345678901234567890'
const env = { SETUP_TOKEN: token, NODE_ENV: 'production' } as NodeJS.ProcessEnv
const identity = { organization: 'Example Helpers', jurisdiction: 'Example County', state: 'zz', publicEmail: 'help@example.test' }
const profile = { name: 'Example Helpers', jurisdiction: 'Example County', state: 'ZZ', email: 'help@example.test' }
const data = {
  username: 'Example.Owner',
  password: 'Synthetic-pass-123',
  email: 'Owner@Example.test',
}
const ready = {
  kind: 'ready',
  bootstrap: 'pending',
  applied: 3,
  expected: 3,
  latest: '0002_more',
} as const
const mocks = vi.hoisted(() => ({ schema: vi.fn(), hash: vi.fn() }))
vi.mock('./migrations', async (getOriginal) => ({
  ...(await getOriginal<typeof import('./migrations')>()),
  readSchemaStatus: mocks.schema,
}))
vi.mock('../auth/password', async (getOriginal) => ({
  ...(await getOriginal<typeof import('../auth/password')>()),
  hashPassword: mocks.hash,
}))
const load = () => import('./owner')

beforeEach(() => {
  mocks.schema.mockReset().mockResolvedValue(ready)
  mocks.hash.mockReset().mockResolvedValue('private-hash')
})

it('requires the exact configured origin and HTTPS in production; local HTTP is development only', async () => {
  const { isSetupOrigin } = await load()
  expect(isSetupOrigin('https://example.test', 'https://example.test', env)).toBe(true)
  expect(isSetupOrigin('https://example.test:8443', 'https://example.test:8443', env)).toBe(true)
  for (const origin of [
    null,
    'null',
    'https://foreign.test',
    'https://example.test/',
    'https://example.test, https://foreign.test',
  ]) {
    expect(isSetupOrigin(origin, 'https://example.test', env)).toBe(false)
  }
  expect(isSetupOrigin('http://localhost:3000', 'http://localhost:3000', env)).toBe(false)
  expect(
    isSetupOrigin('http://localhost:3000', 'http://localhost:3000', { NODE_ENV: 'development' }),
  ).toBe(true)
})

it('accepts only the exact configured long private token', async () => {
  const { validateSetupToken } = await load()
  expect(validateSetupToken(token, env)).toBe(true)
  for (const bad of [null, token.slice(1), token.toUpperCase(), token + ' ', 'tiny']) {
    expect(validateSetupToken(bad, env)).toBe(false)
  }
  expect(validateSetupToken(token, { NODE_ENV: 'production' })).toBe(false)
  expect(
    validateSetupToken('a'.repeat(43), { NODE_ENV: 'production', SETUP_TOKEN: 'a'.repeat(43) }),
  ).toBe(false)
})

const form = (fields: Record<string, string>) => {
  const result = new FormData()
  for (const [key, value] of Object.entries(fields)) result.set(key, value)
  return result
}

it('normalizes login credentials without truncating a multibyte bcrypt password', async () => {
  const { readOwnerInput } = await load()
  expect(readOwnerInput(form({ ...identity, ...data, confirmPassword: data.password }))).toEqual({
    ...data,
    username: 'example.owner',
    email: 'owner@example.test',
    profile: { name: identity.organization, jurisdiction: identity.jurisdiction, state: 'ZZ', email: identity.publicEmail },
  })
  expect(readOwnerInput(form({ ...identity, ...data, confirmPassword: 'other' }))).toBeNull()
  const password = 'é'.repeat(36) + '1'
  expect(readOwnerInput(form({ ...identity, ...data, password, confirmPassword: password }))).toBeNull()
})

function fakeDb(input: { accounts?: boolean; changed?: boolean; failure?: boolean } = {}) {
  const calls: { sql: string; values?: unknown[] }[] = []
  const client: DatabaseClient = {
    async query<T>(sql: string, values?: unknown[]) {
      calls.push({ sql, values })
      if (sql.includes('INSERT INTO public.users') && input.failure)
        throw new Error('private PG connection information')
      return {
        rows: (sql.includes('SELECT EXISTS')
          ? [{ present: Boolean(input.accounts) }]
          : sql.includes('INSERT INTO public.users')
            ? [{ id: 'new-owner-id' }]
            : sql.includes('UPDATE drizzle.pollwatcher_installation') && !input.changed
              ? [{ singleton: true }]
              : []) as T[],
      }
    },
  }
  return { client, calls }
}

describe('first-owner transaction', () => {
  it('locks out concurrent ordinary user inserts, rechecks emptiness, inserts one owner and consumes bootstrap', async () => {
    const { claimFirstOwner } = await load()
    const { client, calls } = fakeDb()
    await expect(claimFirstOwner(client, [], { ...data, profile })).resolves.toEqual({
      kind: 'created',
      userId: 'new-owner-id',
      passwordHash: 'private-hash',
    })
    const sql = calls.map((call) => call.sql)
    expect(sql[0]).toBe('BEGIN ISOLATION LEVEL READ COMMITTED')
    expect(sql.findIndex((s) => s.includes('pg_advisory_xact_lock'))).toBeGreaterThan(0)
    expect(
      sql.findIndex((s) => s.includes('LOCK TABLE public.users IN SHARE ROW EXCLUSIVE MODE')),
    ).toBeLessThan(sql.findIndex((s) => s.includes('SELECT EXISTS')))
    expect(calls.find((c) => c.sql.includes('INSERT INTO public.users'))?.values).toEqual([
      data.username,
      'private-hash',
      data.email,
    ])
    expect(sql.find((s) => s.includes('INSERT INTO public.users'))).toContain("'owner'")
    expect(sql).not.toContain(expect.stringContaining('UPDATE public.users'))
    expect(calls.find((c) => c.sql.includes('INSERT INTO public.site_content'))?.values).toEqual([JSON.stringify(profile), 'new-owner-id'])
    expect(sql.at(-1)).toBe('COMMIT')
  })

  it('makes no account changes if another installer claimed it or any ordinary account exists', async () => {
    const { claimFirstOwner } = await load()
    const existing = fakeDb({ accounts: true })
    await expect(claimFirstOwner(existing.client, [], { ...data, profile })).resolves.toEqual({ kind: 'closed' })
    expect(existing.calls.map(({ sql }) => sql).join(' ')).not.toMatch(/INSERT|UPDATE/)
    mocks.schema.mockResolvedValue({ ...ready, bootstrap: 'complete' })
    const previouslyInstalled = fakeDb()
    await expect(claimFirstOwner(previouslyInstalled.client, [], { ...data, profile })).resolves.toEqual({
      kind: 'closed',
    })
    expect(previouslyInstalled.calls.map(({ sql }) => sql).join(' ')).not.toMatch(/INSERT|UPDATE/)
  })

  it.each([{ changed: true }, { failure: true }])(
    'rolls back partial work and redacts errors (%j)',
    async (failure) => {
      const { claimFirstOwner } = await load()
      const { client, calls } = fakeDb(failure)
      await expect(claimFirstOwner(client, [], { ...data, profile })).resolves.toEqual({ kind: 'unavailable' })
      expect(calls.at(-1)?.sql).toBe('ROLLBACK')
      expect(calls.some(({ sql }) => sql === 'COMMIT')).toBe(false)
    },
  )
})

it('requires a separate public identity, not recovery fields or arbitrary profile keys', async () => {
  const { readOwnerInput } = await load()
  const fields = { ...identity, ...data, confirmPassword: data.password }
  for (const invalid of [{ state: '' }, { state: '123' }, { organization: '' }, { publicEmail: '' }, { jurisdiction: '' }, { publicEmail: 'invalid' }]) {
    expect(readOwnerInput(form({ ...fields, ...invalid }))).toBeNull()
  }
  const owner = readOwnerInput(form({ ...fields, email: '', confirmationBody: 'unreviewed' }))
  expect(owner?.email).toBe(null)
  expect(owner?.profile).not.toHaveProperty('confirmationBody')
})
