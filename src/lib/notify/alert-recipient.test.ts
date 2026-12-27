import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ORG } from '@/lib/config'
import { alertConfirmationFailure } from './confirmations'

const mock = vi.hoisted(() => ({ send: vi.fn(), insert: vi.fn(), claim: vi.fn(), select: vi.fn() }))
vi.mock('@/lib/db', () => ({ db: { insert: mock.insert, select: mock.select } }))
vi.mock('./email', async (actual) => ({ ...await actual<typeof import('./email')>(), sendEmail: mock.send }))
const params = { volunteerName: 'Private Fixture', volunteerEmail: 'person@example.test', error: 'provider detail' }

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('CONFIRMATION_ALERT_EMAIL', '')
  vi.stubEnv('EMAIL_REPLY_TO', '')
  vi.stubEnv('EMAIL_FROM', 'sender@example.test')
  mock.send.mockResolvedValue({ ok: true })
  mock.claim.mockResolvedValue([{ kind: 'confirmation_failure' }])
  mock.insert.mockReturnValue({ values: () => ({ onConflictDoUpdate: () => ({ returning: mock.claim }) }) })
  mock.select.mockReturnValue({ from: () => ({ where: async () => [{ n: 3 }] }) })
})
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks() })

it.each(['', 'monitor@example.test'])('sends only a generic service notice to a new installation mailbox (%s)', async (reply) => {
  expect(ORG.email).toBe('organizers@example.test')
  vi.stubEnv('EMAIL_REPLY_TO', reply)
  await alertConfirmationFailure(params)
  expect(mock.send).toHaveBeenCalledOnce()
  const message = mock.send.mock.calls[0][0]
  expect(message.to).toBe(reply || 'sender@example.test')
  expect(message.text).toContain('confirmation')
  expect(JSON.stringify(message)).not.toMatch(/Private Fixture|person@example|provider detail|organizers@example/)
})

it('honors a private alert mailbox without sending volunteer details to the reply mailbox', async () => {
  vi.stubEnv('CONFIRMATION_ALERT_EMAIL', 'operator@example.test')
  vi.stubEnv('EMAIL_REPLY_TO', 'reply@example.test')
  await alertConfirmationFailure(params)
  expect(mock.send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ to: 'operator@example.test', text: expect.stringContaining(params.volunteerEmail) }))
})

it.each(['', 'not-a-mailbox', 'organizers@example.test', 'first@example.test,second@example.test'])('does not reserve a slot or send to an unconfigured or invalid destination (%s)', async (value) => {
  vi.stubEnv('CONFIRMATION_ALERT_EMAIL', value)
  if (!value) vi.stubEnv('EMAIL_FROM', '')
  await alertConfirmationFailure(params)
  expect(mock.insert).not.toHaveBeenCalled()
  expect(mock.send).not.toHaveBeenCalled()
})

it('keeps the hourly cap for fallback notifications', async () => {
  mock.claim.mockResolvedValueOnce([])
  await alertConfirmationFailure(params)
  expect(mock.send).not.toHaveBeenCalled()
})

it('preserves an existing deployment contact but gives the private setting priority', async () => {
  vi.resetModules()
  vi.stubEnv('NEXT_PUBLIC_ORG_EMAIL', 'legacy@example.test')
  const { confirmationAlertDestination } = await import('./alert-recipient')
  expect(confirmationAlertDestination()).toEqual({ to: 'legacy@example.test', detailed: true })
  vi.stubEnv('CONFIRMATION_ALERT_EMAIL', 'restricted@example.test')
  expect(confirmationAlertDestination()).toEqual({ to: 'restricted@example.test', detailed: true })
})
