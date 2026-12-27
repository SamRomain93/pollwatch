import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createHmac } from 'node:crypto'
import { sendEmail, emailSetup } from './email'
import { POST } from '../../app/api/delivery/email/route'

const store = vi.hoisted(() => ({
  isEmailSuppressed: vi.fn<() => Promise<boolean>>(),
  recordAccepted: vi.fn<() => Promise<void>>(),
  applyMailEvent: vi.fn<() => Promise<'applied' | 'replay' | 'unmatched'>>(),
}))
vi.mock('./delivery-store', () => store)
const key = 'mail-webhook-test-secret-not-for-production'
const from = 'draft@example.test'
const to = 'Demo@example.test'
const mail = { to, text: 'test', html: '<p>test</p>', subject: 'test' }
const event = { source: 'relay-one', eventId: 'evt.1', messageId: 'mail.1', recipient: to, status: 'bounced' }
const post = vi.fn()

function callback(body: string, opts?: { ts?: string; sign?: string; type?: string }) {
  const ts = opts?.ts ?? String(Math.floor(Date.now() / 1000))
  const hash = createHmac('sha256', key).update(`pw-mail-event-v1.${ts}.${opts?.sign ?? body}`).digest('hex')
  return POST(new Request('https://app.example.test/api/delivery/email', {
    method: 'POST', body, headers: { 'Content-Type': opts?.type ?? 'application/json',
      'X-PW-Timestamp': ts, 'X-PW-Signature': `v1=${hash}` },
  }))
}

beforeEach(() => {
  vi.stubEnv('EMAIL_PROVIDER', 'api')
  vi.stubEnv('EMAIL_FROM', from)
  vi.stubEnv('EMAIL_API_URL', 'https://relay.example.test/send')
  vi.stubEnv('EMAIL_API_KEY', 'test-key')
  vi.stubEnv('EMAIL_API_CONFIG', '{"idPath":"id"}')
  vi.stubEnv('EMAIL_DELIVERY_SOURCE', 'relay-one')
  vi.stubEnv('EMAIL_DELIVERY_WEBHOOK_SECRET', key)
  store.isEmailSuppressed.mockReset().mockResolvedValue(false)
  store.recordAccepted.mockReset().mockResolvedValue(undefined)
  store.applyMailEvent.mockReset().mockResolvedValue('applied')
  post.mockReset().mockImplementation(async () => Response.json({ id: 'mail.1' }, { status: 202 }))
  vi.stubGlobal('fetch', post)
})
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

it('checks central suppression for every live transport, even without callbacks', async () => {
  vi.stubEnv('EMAIL_DELIVERY_SOURCE', undefined)
  vi.stubEnv('EMAIL_DELIVERY_WEBHOOK_SECRET', undefined)
  vi.stubEnv('CAMPAIGN_COMMANDER_TRANSACTIONAL_KEY', 'cc-test')
  vi.stubEnv('RESEND_API_KEY', 're-test')
  store.isEmailSuppressed.mockResolvedValue(true)
  for (const provider of ['resend', 'api', 'campaign-commander', 'postmark', 'sendgrid', 'brevo', 'mailgun']) {
    vi.stubEnv('EMAIL_PROVIDER', provider)
    vi.stubEnv('MAILGUN_DOMAIN', 'mail.example.test')
    expect(await sendEmail(mail)).toEqual({ ok: false, suppressed: true, error: 'Email recipient is suppressed.' })
  }
  expect(store.isEmailSuppressed).toHaveBeenCalledTimes(7)
  expect(store.isEmailSuppressed).toHaveBeenCalledWith(to.toLowerCase())
  expect(post).not.toHaveBeenCalled()
})

it('fails closed when suppression is unavailable, without reflecting the exception', async () => {
  store.isEmailSuppressed.mockRejectedValue(new Error('private-db-connection'))
  expect(await sendEmail(mail)).toEqual({ ok: false, error: 'Email suppression check unavailable.' })
  expect(post).not.toHaveBeenCalled()
})

it('records the API receipt as acceptance and does not retry after tracking failure', async () => {
  store.recordAccepted.mockRejectedValueOnce(new Error('private-db-connection'))
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  expect(await sendEmail(mail)).toEqual({ ok: true, id: 'mail.1' })
  expect(store.recordAccepted).toHaveBeenCalledWith('relay-one', 'mail.1', to.toLowerCase())
  expect(post).toHaveBeenCalledOnce()
  expect(JSON.stringify(logged.mock.calls)).not.toContain('private-db-connection')
})

it('fails dry validation when callback settings or generic receipt mappings are incomplete', () => {
  vi.stubEnv('EMAIL_API_CONFIG', '{}')
  expect(emailSetup().ok).toBe(false)
  vi.stubEnv('EMAIL_API_CONFIG', '{"idPath":"id"}')
  vi.stubEnv('EMAIL_DELIVERY_WEBHOOK_SECRET', '')
  expect(emailSetup().ok).toBe(false)
  expect(post).not.toHaveBeenCalled()
})

it('rejects malformed, tampered, expired, oversized or foreign callbacks before storage', async () => {
  const raw = JSON.stringify(event)
  expect((await callback(raw, { sign: raw.replace('bounced', 'delivered') })).status).toBe(401)
  expect((await callback(raw, { ts: String(Math.floor(Date.now() / 1000) - 301) })).status).toBe(401)
  expect((await callback(JSON.stringify({ ...event, status: 'opened' }))).status).toBe(400)
  expect((await callback(JSON.stringify({ ...event, source: 'untrusted' }))).status).toBe(400)
  expect((await callback(raw + ' '.repeat(33000))).status).toBe(413)
  expect((await callback(raw, { type: 'text/plain' })).status).toBe(415)
  expect(store.applyMailEvent).not.toHaveBeenCalled()
})

it('reports an unmatched receipt as retryable and acknowledges applied and duplicate callbacks without PII', async () => {
  const raw = JSON.stringify(event)
  store.applyMailEvent.mockResolvedValueOnce('unmatched').mockResolvedValueOnce('applied').mockResolvedValueOnce('replay')
  expect((await callback(raw)).status).toBe(409)
  expect(await (await callback(raw)).json()).toEqual({ ok: true })
  expect(await (await callback(raw)).json()).toEqual({ ok: true })
  expect(store.applyMailEvent).toHaveBeenLastCalledWith({ ...event, recipient: to.toLowerCase() })
})
