import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { DEFAULT_BRAND } from '@/lib/brand/profile'
import { emailSetup, sendEmail } from './email'
import { confirmationEmail, confirmationFailureAlert, reminderEmail } from './templates'

const mock = vi.hoisted(() => ({ profile: vi.fn(), gate: vi.fn(), receipt: vi.fn() }))
vi.mock('@/lib/brand', () => ({ getBrandProfile: mock.profile }))
vi.mock('./delivery-store', () => ({ isEmailSuppressed: mock.gate, recordAccepted: mock.receipt }))
const smtp = vi.hoisted(() => ({ create: vi.fn(), send: vi.fn(), close: vi.fn() }))
vi.mock('nodemailer', () => ({ createTransport: smtp.create }))
function useSMTP() {
  vi.stubEnv('EMAIL_PROVIDER', 'smtp')
  vi.stubEnv('SMTP_HOST', 'mail.example.test')
  vi.stubEnv('SMTP_PORT', '587')
  vi.stubEnv('SMTP_USER', 'account')
  vi.stubEnv('SMTP_PASSWORD', 'fixture-smtp-password')
  smtp.create.mockReset().mockReturnValue({ sendMail: smtp.send, close: smtp.close })
  smtp.send.mockReset().mockResolvedValue({ accepted: [to], messageId: '<receipt@example.test>' })
  smtp.close.mockReset()
}

it.each(['465', '587', '2525'])('submits a branded, suppression-checked SMTP message on %s with verified TLS', async port => {
  useSMTP()
  vi.stubEnv('SMTP_PORT', port)
  expect(emailSetup()).toMatchObject({ provider: 'smtp', ok: true, attachments: true })
  expect(smtp.create).not.toHaveBeenCalled()
  const result = await sendEmail({ ...message(), attachments: [{ name: 'file.csv', content: 'Task,Shift' }] })
  expect(result).toEqual({ ok: true, id: '<receipt@example.test>' })
  expect(smtp.create).toHaveBeenCalledWith(expect.objectContaining({
    secure: port === '465', requireTLS: true, tls: expect.objectContaining({ rejectUnauthorized: true }),
    disableFileAccess: true, disableUrlAccess: true,
  }))
  expect(smtp.send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    envelope: { from, to: [to] }, from: { name: profile.name, address: from }, replyTo: profile.email,
    subject: 'Join Riverside & Neighbors', attachments: [{ filename: 'file.csv', content: 'Task,Shift' }],
  }))
  expect(mock.gate).toHaveBeenCalledExactlyOnceWith(to.toLowerCase())
  expect(mock.receipt).toHaveBeenCalledWith('fixture-account', '<receipt@example.test>', to.toLowerCase())
  expect(smtp.close).toHaveBeenCalledOnce()
  expect(fetcher).not.toHaveBeenCalled()
})

it('fails closed on missing or invalid SMTP settings, suppression or unknown acceptance', async () => {
  useSMTP()
  for (const [name, value] of [['SMTP_PORT', '0'], ['SMTP_PORT', '65536'], ['SMTP_HOST', 'https://smtp.example.test'],
    ['SMTP_USER', ''], ['SMTP_PASSWORD', ''], ['EMAIL_FROM', '']]) {
    const original = process.env[name]
    vi.stubEnv(name, value)
    expect(emailSetup().ok).toBe(false)
    expect((await sendEmail(message())).ok).toBe(false)
    vi.stubEnv(name, original)
  }
  mock.gate.mockResolvedValueOnce(true)
  expect(await sendEmail(message())).toMatchObject({ ok: false, suppressed: true })
  expect(smtp.create).not.toHaveBeenCalled()
  smtp.send.mockRejectedValueOnce(new Error('Private SMTP response'))
  const response = await sendEmail(message())
  expect(response).toMatchObject({ ok: false, unknown: true })
  expect(JSON.stringify(response)).not.toContain('Private SMTP')
  expect(smtp.send).toHaveBeenCalledOnce()
  expect(mock.receipt).not.toHaveBeenCalled()
})

const fetcher = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>()
const profile = {
  ...DEFAULT_BRAND, name: 'Riverside & Neighbors', email: 'help@riverside.example.test',
  siteDomain: 'display.example.test', confirmationSubject: 'Join {{organization}}',
  confirmationBody: 'Hello {{firstName}} <example>.', reminderSubject: 'Current observer roster',
}
const to = 'Ada@volunteer.example.test'
const link = 'https://trusted.example.test/activate?token=fixture&mode=single'
const from = 'verified@provider.example.test'
const auth = 'https://auth.example.test/token'
const message = () => confirmationEmail({ to, firstName: 'Ada', activationUrl: link })

beforeEach(() => {
  vi.stubEnv('NODE_ENV', 'production')
  vi.stubEnv('EMAIL_FROM', from)
  vi.stubEnv('EMAIL_REPLY_TO', undefined)
  vi.stubEnv('EMAIL_DELIVERY_SOURCE', 'fixture-account')
  vi.stubEnv('EMAIL_DELIVERY_WEBHOOK_SECRET', 'fixture-inbound-signing-secret-only')
  vi.stubEnv('EMAIL_API_URL', 'https://relay.example.test/send')
  vi.stubEnv('EMAIL_API_KEY', 'fixture-api-key')
  vi.stubEnv('EMAIL_API_CONFIG', '{"idPath":"id"}')
  vi.stubEnv('RESEND_API_KEY', 'fixture-resend-key')
  vi.stubEnv('CAMPAIGN_COMMANDER_TRANSACTIONAL_KEY', 'fixture-cc-key')
  vi.stubEnv('MAILGUN_DOMAIN', 'mail.example.test')
  mock.profile.mockReset().mockResolvedValue(profile)
  mock.gate.mockReset().mockResolvedValue(false)
  mock.receipt.mockReset().mockResolvedValue(undefined)
  fetcher.mockReset().mockImplementation(async (url) => url === auth
    ? Response.json({ access_token: 'fixture-token', token_type: 'Bearer' })
    : Response.json({ id: 'fixture.1', MessageID: 'fixture.1', ErrorCode: 0, messageId: 'fixture.1' },
      { status: 202, headers: { 'x-message-id': 'fixture.1' } }))
  vi.stubGlobal('fetch', fetcher)
})

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

it.each(['campaign-commander', 'resend', 'postmark', 'brevo', 'sendgrid', 'mailgun', 'api', 'hmac', 'oauth2'])('sends one branded submission through %s and binds the receipt to the original address', async (transport) => {
  const adapterAuth = transport === 'hmac' || transport === 'oauth2'
  vi.stubEnv('EMAIL_PROVIDER', adapterAuth ? 'api' : transport)
  if (adapterAuth) vi.stubEnv('EMAIL_API_CONFIG', JSON.stringify({ auth: { type: transport }, idPath: 'id' }))
  if (transport === 'hmac') vi.stubEnv('EMAIL_API_SIGNING_SECRET', 'fixture-outbound-signing-secret-only')
  if (transport === 'oauth2') {
    vi.stubEnv('EMAIL_OAUTH_TOKEN_URL', auth)
    vi.stubEnv('EMAIL_OAUTH_CLIENT_ID', 'fixture-client')
    vi.stubEnv('EMAIL_OAUTH_CLIENT_SECRET', 'fixture-oauth-secret')
    vi.stubEnv('EMAIL_OAUTH_REFRESH_TOKEN', 'fixture-refresh')
  }
  const original = { ...message(), attachments: [{ name: 'report.txt', content: 'fixture' }] }
  expect(await sendEmail(original)).toEqual({ ok: true, id: 'fixture.1' })
  expect(original.subject).not.toBe('Join Riverside & Neighbors')
  const submissions = fetcher.mock.calls.filter(([url]) => url !== auth)
  expect(submissions).toHaveLength(1)
  const body = submissions[0][1]?.body
  const wire = body instanceof FormData
    ? JSON.stringify([...body.entries()].map(([key, val]) => [key, typeof val === 'string' ? val : val.name]))
    : String(body)
  for (const expected of [to, from, profile.name, profile.email, 'Join Riverside & Neighbors',
    'Hello Ada &lt;example&gt;', link, 'report.txt']) expect(wire).toContain(expected)
  expect(wire).not.toContain(profile.siteDomain)
  expect(mock.profile).toHaveBeenCalledOnce()
  expect(mock.gate).toHaveBeenCalledExactlyOnceWith(to.toLowerCase())
  expect(mock.receipt).toHaveBeenCalledWith('fixture-account', 'fixture.1', to.toLowerCase())
  const expectedBindings = transport === 'campaign-commander' ? 2 : 1
  expect(mock.receipt).toHaveBeenCalledTimes(expectedBindings)
})

it('keeps operator alert destinations intact and honors an explicit reply mailbox', async () => {
  vi.stubEnv('EMAIL_PROVIDER', 'resend')
  vi.stubEnv('EMAIL_REPLY_TO', 'monitored@provider.example.test')
  await sendEmail(confirmationFailureAlert({ to: 'ops@example.test', volunteerName: 'Ada', volunteerEmail: to, outstanding: 1, providerError: 'fixture' }))
  const body = JSON.parse(String(fetcher.mock.calls[0][1]?.body))
  expect(body.to).toEqual(['ops@example.test'])
  expect(body.reply_to).toBe('monitored@provider.example.test')
  expect(mock.receipt).toHaveBeenCalledExactlyOnceWith('fixture-account', 'fixture.1', 'ops@example.test')
})

it('leaves raw copy intact while using the current sender identity', async () => {
  vi.stubEnv('EMAIL_PROVIDER', 'api')
  expect(await sendEmail({ to, subject: 'Raw subject', html: '<p>Raw HTML</p>', text: 'Raw text' })).toMatchObject({ ok: true })
  expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toMatchObject({ to, fromEmail: from, fromName: profile.name,
    replyTo: profile.email, subject: 'Raw subject', html: '<p>Raw HTML</p>', text: 'Raw text' })
})

it('validates the rendered subject before making any submission', async () => {
  vi.stubEnv('EMAIL_PROVIDER', 'api')
  mock.profile.mockResolvedValueOnce({ ...profile, confirmationSubject: 'bad\nBCC:' })
  expect(await sendEmail(message())).toEqual({ ok: false, error: 'Invalid email recipient or header.' })
  expect(fetcher).not.toHaveBeenCalled()
})

it('sends the current branded reminder without losing backup instructions or the trusted link', async () => {
  vi.stubEnv('EMAIL_PROVIDER', 'resend')
  const startsAt = new Date('2026-11-03T14:00:00Z')
  const endsAt = new Date('2026-11-03T18:00:00Z')
  const myShiftsUrl = 'https://trusted.example.test/my-shifts'
  expect(await sendEmail(reminderEmail({ to, firstName: 'Ada', daysUntil: 1, electionName: 'Test Election', slot: 'backup',
    slotLabel: 'Backup', locationName: 'Test Hall', locationAddress: '12 Test Rd', startsAt, endsAt, myShiftsUrl }))).toMatchObject({ ok: true })
  const wire = JSON.parse(String(fetcher.mock.calls[0][1]?.body))
  expect(wire.subject).toMatch(/^\[Backup\] Current observer roster:/)
  for (const expected of [myShiftsUrl, 'Do not attend', 'Test Hall', '12 Test Rd', 'Test Election']) {
    expect(wire.text).toContain(expected)
    expect(wire.html).toContain(expected)
  }
})

it('validates CLI settings without loading branding or connecting to any service', () => {
  vi.stubEnv('EMAIL_PROVIDER', 'api')
  expect(emailSetup()).toMatchObject({ ok: true })
  expect(mock.profile).not.toHaveBeenCalled()
  expect(mock.gate).not.toHaveBeenCalled()
  expect(fetcher).not.toHaveBeenCalled()
})

it('holds a single-attempt send with an ambiguous status instead of marking it retryable', async () => {
  vi.stubEnv('EMAIL_PROVIDER', 'resend')
  fetcher.mockResolvedValueOnce(new Response(null, { status: 503 }))
  expect(await sendEmail(message(), { maxAttempts: 1 })).toMatchObject({ ok: false, unknown: true })
  expect(fetcher).toHaveBeenCalledOnce()
  expect(mock.receipt).not.toHaveBeenCalled()
})
