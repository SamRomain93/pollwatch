import { afterEach, expect, it, vi } from 'vitest'

import { ORG } from './config'
import { INTEREST_CONSENT } from './interest'
import { confirmationEmail } from './notify/templates'
import { sendEmail } from './notify/email'
import { buildPoolConfig } from './db/connection-url'
import { newSignupsClosed } from './signups'

const synthetic = { to: 'observer@example.test', firstName: 'Test', activationUrl: 'https://example.test/activate' }

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

it('keeps consent and mail aligned with public settings and omits remote images', () => {
  expect(ORG.email).toMatch(/^[^@\s]+@[^@\s]+\.[^@\s]+$/)
  expect(INTEREST_CONSENT).toContain(ORG.name)
  const email = confirmationEmail(synthetic)
  expect(email.text).toContain(ORG.name)
  expect(email.html).not.toMatch(/<img/i)
})

it('does not apply a previous installation’s signup exception to a fresh instance', () => {
  expect(newSignupsClosed('election_day', '2026-11-03', new Date('2026-10-24T12:00:00Z'))).toBe(false)
})

it('verifies database certificates unless using explicit local development mode', () => {
  vi.stubEnv('DATABASE_SSL', undefined)
  vi.stubEnv('DATABASE_CA_CERT', undefined)
  expect(buildPoolConfig('postgres://db.example.test/example').ssl).toEqual({rejectUnauthorized: true})
  vi.stubEnv('DATABASE_SSL', 'disable')
  expect(buildPoolConfig('postgres://127.0.0.1/demo').ssl).toBe(false)
  expect(() => buildPoolConfig('postgres://db.example.test/demo')).toThrow(/local/i)
})

it('requires an explicit provider for network delivery and never logs production message bodies', async () => {
  const fetcher = vi.fn().mockResolvedValue(new Response('{}'))
  vi.stubGlobal('fetch', fetcher)
  const log = vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.stubEnv('VERCEL_ENV', 'production')
  vi.stubEnv('CAMPAIGN_COMMANDER_TRANSACTIONAL_KEY', 'example-only')
  for (const setting of ['console', undefined, 'unknown']) {
    vi.stubEnv('EMAIL_PROVIDER', setting)
    const result = await sendEmail(confirmationEmail(synthetic))
    expect(result.ok).toBe(false)
  }
  expect(fetcher).not.toHaveBeenCalled()
  expect(log).not.toHaveBeenCalled()
})

it('requires one explicit database name before an installer or script can open a pool', () => {
  for (const path of ['', '/', '/%20', '/%00', '//', '/a/b', '/%2F', '/?application_name=demo']) {
    expect(() => buildPoolConfig(`postgres://127.0.0.1${path}`)).toThrow(/database name/)
  }
  expect(buildPoolConfig('postgresql://127.0.0.1/qa-1').connectionString).toContain('/qa-1')
})

it('does not accept URL options that replace the host or TLS policy', () => {
  vi.stubEnv('DATABASE_SSL', 'disable')
  for (const key of ['host', 'ssl', 'sslmode', 'sslcert']) {
    expect(() => buildPoolConfig(`postgres://127.0.0.1/demo?${key}=ignore`)).toThrow(/options/)
  }
})

it.each([
  ['backup', () => import('../app/api/cron/backup/route')],
  ['digest', () => import('../app/api/cron/digest/route')],
  ['reminders', () => import('../app/api/cron/reminders/route')],
  ['confirmations', () => import('../app/api/cron/confirmations/route')],
] as const)('disables the %s job until a secret is supplied', async (name, load) => {
  vi.stubEnv('CRON_SECRET', undefined)
  const route = await load()
  const request = new Request(`http://localhost/api/cron/${name}`)
  expect((await route.GET(request)).status).toBe(503)
  vi.stubEnv('CRON_SECRET', 'example-only')
  expect((await route.GET(request)).status).toBe(401)
})

it('does not log remote links from a console-mode CLI', async () => {
  vi.stubEnv('SITE_URL', 'https://observers.example.test')
  vi.stubEnv('EMAIL_PROVIDER', 'console')
  const print = vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  expect((await sendEmail(confirmationEmail(synthetic))).ok).toBe(false)
  expect(print).not.toHaveBeenCalled()
})
