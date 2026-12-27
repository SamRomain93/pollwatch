import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { emailSetup } from './email'
import { deliverConfirmation } from './confirmations'

const m = vi.hoisted(() => ({ check: vi.fn(), remove: vi.fn(), insert: vi.fn(), send: vi.fn() }))
vi.mock('./delivery-store', () => ({ isEmailSuppressed: m.check }))
vi.mock('./email', async (actual) => ({ ...await actual<typeof import('./email')>(), sendEmail: m.send }))
vi.mock('@/lib/url', () => ({ siteUrl: async () => 'https://example.test' }))
vi.mock('@/lib/db', () => {
  const tx = {
    delete: () => ({ where: m.remove }), insert: () => ({ values: m.insert }),
    update: () => ({ set: () => ({ where: vi.fn() }) }),
  }
  return { db: { ...tx, transaction: (fn: (value: typeof tx) => unknown) => fn(tx),
    query: { authTokens: { findFirst: vi.fn() } } } }
})
const person = { volunteerId: 'fixture', to: 'fixture@example.test', firstName: 'Example' }
beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('EMAIL_FROM', 'sender@example.test')
  vi.stubEnv('EMAIL_PROVIDER', 'resend')
  vi.stubEnv('RESEND_API_KEY', 'fixture')
  m.send.mockResolvedValue({ ok: true })
})
afterEach(() => { vi.unstubAllEnvs() })

it.each(['not configured', 'suppressed', 'check unavailable'])('does not replace an activation link if %s', async (problem) => {
  if (problem === 'not configured') vi.stubEnv('EMAIL_PROVIDER', 'invalid')
  if (problem === 'suppressed') m.check.mockResolvedValue(true)
  if (problem === 'check unavailable') m.check.mockRejectedValue(new Error('offline'))
  const result = await deliverConfirmation(person)
  expect(result.ok).toBe(false)
  if (problem === 'suppressed') expect(result).toMatchObject({ suppressed: true })
  expect(m.remove).not.toHaveBeenCalled()
  expect(m.insert).not.toHaveBeenCalled()
  expect(m.send).not.toHaveBeenCalled()
})
it('checks suppression before rotating and submitting the confirmation', async () => {
  m.check.mockResolvedValue(false)
  expect(await deliverConfirmation(person)).toMatchObject({ ok: true })
  expect(m.check).toHaveBeenCalledWith(person.to)
  expect(m.check).toHaveBeenCalledBefore(m.remove)
  expect(m.insert).toHaveBeenCalledWith(expect.objectContaining({ purpose: 'confirm_email', volunteerId: person.volunteerId }))
  expect(m.insert).toHaveBeenCalledBefore(m.send)
})

it.each(['resend', 'campaign-commander'])('requires an explicit verified sender before rotating links for %s', async (provider) => {
  vi.stubEnv('EMAIL_PROVIDER', provider)
  vi.stubEnv('CAMPAIGN_COMMANDER_TRANSACTIONAL_KEY', 'fixture')
  vi.stubEnv('EMAIL_FROM', '  ')
  expect(emailSetup()).toMatchObject({ ok: false, detail: expect.stringContaining('EMAIL_FROM') })
  expect(await deliverConfirmation(person)).toMatchObject({ ok: false })
  expect(m.remove).not.toHaveBeenCalled()
  expect(m.insert).not.toHaveBeenCalled()
  expect(m.send).not.toHaveBeenCalled()
})
