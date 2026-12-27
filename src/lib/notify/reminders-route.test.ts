import { PgDialect } from 'drizzle-orm/pg-core'
import { sql, type SQL } from 'drizzle-orm'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { GET } from '@/app/api/cron/reminders/route'
import { DEFAULT_BRAND } from '@/lib/brand/profile'
import { createDraft, policySchema } from '@/lib/policy/model'

const m = vi.hoisted(() => ({ getPolicy: vi.fn(), canText: vi.fn(), select: vi.fn(), claim: vi.fn(), record: vi.fn() }))
vi.mock('@/lib/db', () => ({ db: { select: m.select, insert: m.claim, update: m.record } }))
vi.mock('@/lib/brand', () => ({ getBrand: async () => ({ name: 'Fixture Observers', term: 'election observer', email: 'help@example.test', phone: '2025550100' }) }))
vi.mock('@/lib/notify/digest', () => ({ recordRun: vi.fn() }))
vi.mock('@/lib/notify/suppression', async (original) => ({ ...await original<typeof import('./suppression')>(), countAtRisk: async () => 0 }))
vi.mock('@/lib/policy', () => ({ getPolicy: m.getPolicy, POLICY_KEY: 'intake.policy.v1' }))
vi.mock('./delivery-store', () => ({ canText: m.canText }))
vi.mock('@/lib/url', () => ({ siteUrl: async () => 'https://app.example.test' }))

const fetcher = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>()
const revision = '03cb6d27-ecbd-4d42-ab6c-386ee884631d'
const draft = createDraft()
const policy = policySchema.parse({ ...draft, reviewed: true, registrationOpen: true, revision,
  jurisdiction: 'Fixture County', contactEmail: DEFAULT_BRAND.email, privacyNotice: 'Privacy', terms: 'Terms',
  eligibilityText: 'Eligibility', registrationConsent: 'Consent', fields: { ...draft.fields, cellPhone: 'optional' },
  smsConsent: 'Text me shift reminders',
})
const volunteerId = '73a43ab4-632e-4573-8c37-5ca8801a599c'
const request = () => new Request('https://app.example.test/api/cron/reminders', { headers: { Authorization: 'Bearer job-fixture' } })
const dialect = new PgDialect()

beforeEach(() => {
  vi.stubEnv('CRON_SECRET', 'job-fixture')
  vi.stubEnv('SMS_ENABLED', 'true')
  vi.stubEnv('SMS_API_URL', 'https://relay.example.test/sms')
  vi.stubEnv('SMS_API_KEY', 'fixture-sms-key')
  vi.stubEnv('SMS_FROM', '+12025550160')
  vi.stubEnv('SMS_STOP_WEBHOOK_SECRET', 'fixture-stop-signing-secret-only')
  vi.stubGlobal('fetch', fetcher)
  fetcher.mockReset().mockImplementation(async () => Response.json({ id: 'sms-accepted' }, { status: 202 }))
  m.getPolicy.mockReset().mockResolvedValue(policy)
  m.canText.mockReset().mockResolvedValue(true)
  m.claim.mockReset().mockReturnValue({ values: () => ({ onConflictDoUpdate: () => ({ returning: async () => [{ id: 'claimed' }] }) }) })
  m.record.mockReset().mockReturnValue({ set: () => ({ where: async () => undefined }) })
  let firstBatch = true
  m.select.mockReset().mockImplementation((fields: { smsDue?: SQL }) => {
    const query = { from: () => query, innerJoin: () => query, where: () => {
      if (!fields.smsDue) return query // Subquery in the real unclaimed predicate.
      if (!firstBatch) return []
      firstBatch = false
      if (dialect.sqlToQuery(fields.smsDue).sql === 'false') return []
      return [{ assignmentId: 'assignment', slot: 'backup', startsAt: new Date('2090-11-07T14:00:00Z'),
        endsAt: new Date('2090-11-07T18:00:00Z'), locationName: 'Fixture Hall', volunteerId, cellPhone: '2025550174',
        emailDue: false, smsDue: true }]
    }, getSQL: () => sql`(select 1)` }
    return query
  })
})

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

it('never claims a text reminder while current policy hides phone collection', async () => {
  m.getPolicy.mockResolvedValue({ ...policy, fields: { ...policy.fields, cellPhone: 'hidden' } })
  expect((await GET(request())).status).toBe(200)
  expect(m.claim).not.toHaveBeenCalled()
  expect(fetcher).not.toHaveBeenCalled()
})

it('does not submit after the final bound-consent or STOP check rejects a claimed reminder', async () => {
  m.canText.mockResolvedValueOnce(false)
  const result = await GET(request())
  expect(await result.json()).toMatchObject({ summary: { day_before: { sms: { accepted: 0, skipped: 1 } } } })
  expect(m.canText).toHaveBeenCalledExactlyOnceWith(volunteerId, '2025550174', '+12025550174', { key: 'intake.policy.v1', revision })
  expect(fetcher).not.toHaveBeenCalled()
})

it('sends the allowed backup reminder once and stores its accepted receipt', async () => {
  const result = await GET(request())
  expect(await result.json()).toMatchObject({ summary: { day_before: { sms: { accepted: 1 } } } })
  expect(fetcher).toHaveBeenCalledOnce()
  const body = JSON.parse(String(fetcher.mock.calls[0][1]?.body))
  expect(body.to).toBe('+12025550174')
  expect(body.text).toContain('Fixture Observers')
  expect(body.text).toContain('Do not attend unless')
  expect(body.text).toContain('Reply STOP to opt out.')
  expect(m.record).toHaveBeenCalledOnce()
})
