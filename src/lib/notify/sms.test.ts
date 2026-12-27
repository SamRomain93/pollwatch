import { createHmac } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { sendSms } from './sms'
import { POST } from '../../app/api/delivery/sms/route'
import { createDraft, policySchema } from '@/lib/policy/model'

const phone = '2025550174'
const from = '+12025550160'
const to = '+12025550174'
const id = '930a34b2-48f6-48d6-966a-5b77dba125cf'
const secret = 'fixture-stop-key-not-for-production-only'
const send = { to: phone, volunteerId: id, body: 'Shift tomorrow' }
const stop = { from: to, to: from, action: 'STOP', eventId: 'stop.44' }
const post = vi.fn()
const store = vi.hoisted(() => ({ canText: vi.fn(), applySmsStop: vi.fn() }))
const getPolicy = vi.hoisted(() => vi.fn())
vi.mock('@/lib/policy', () => ({ getPolicy, POLICY_KEY: 'intake.policy.v1' }))
vi.mock('./delivery-store', () => store)

const draft = createDraft()
const policy = policySchema.parse({
  ...draft, revision: '03cb6d27-ecbd-4d42-ab6c-386ee884631d',
  reviewed: true, registrationOpen: true, jurisdiction: 'Fixture County',
  contactEmail: 'help@example.test', privacyNotice: 'Fixture privacy', terms: 'Fixture terms',
  eligibilityText: 'Fixture eligibility', registrationConsent: 'Fixture registration',
  fields: { ...draft.fields, cellPhone: 'optional' }, smsConsent: 'Text me shift reminders',
})

beforeEach(() => {
  vi.stubEnv('SMS_ENABLED', 'true')
  vi.stubEnv('SMS_API_URL', 'https://sms.example.test/send')
  vi.stubEnv('SMS_API_KEY', 'unit-test-key')
  vi.stubEnv('SMS_API_CONFIG', undefined)
  vi.stubEnv('SMS_FROM', from)
  vi.stubEnv('SMS_STOP_WEBHOOK_SECRET', secret)
  store.canText.mockReset().mockResolvedValue(true)
  getPolicy.mockReset().mockResolvedValue(policy)
  store.applySmsStop.mockReset().mockResolvedValue(undefined)
  post.mockReset().mockResolvedValue(Response.json({ id: 'sms.1' }, { status: 202 }))
  vi.stubGlobal('fetch', post)
})
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })

it('requires explicit enablement and complete, secure adapter and STOP settings', async () => {
  vi.stubEnv('SMS_ENABLED', undefined)
  expect((await sendSms(send)).ok).toBe(false)
  vi.stubEnv('SMS_ENABLED', 'true')
  vi.stubEnv('SMS_STOP_WEBHOOK_SECRET', undefined)
  expect((await sendSms(send)).ok).toBe(false)
  vi.stubEnv('SMS_STOP_WEBHOOK_SECRET', secret)
  vi.stubEnv('SMS_API_URL', 'http://sms.example.test/send')
  expect((await sendSms(send)).ok).toBe(false)
  expect(store.canText).not.toHaveBeenCalled()
  expect(post).not.toHaveBeenCalled()
})

it('requires a valid non-null phone and bound current consent before making the outbound request', async () => {
  expect((await sendSms({ ...send, to: null })).ok).toBe(false)
  expect((await sendSms({ ...send, to: 'call ' + phone })).ok).toBe(false)
  expect(store.canText).not.toHaveBeenCalled()
  store.canText.mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('must not expose DB info'))
  expect((await sendSms(send)).ok).toBe(false)
  expect((await sendSms(send)).ok).toBe(false)
  expect(store.canText).toHaveBeenCalledWith(id, phone, to, { key: 'intake.policy.v1', revision: policy.revision })
  expect(post).not.toHaveBeenCalled()
})

it.each([
  ['missing policy', null],
  ['unreviewed policy', { ...policy, reviewed: false }],
  ['paused intake', { ...policy, registrationOpen: false }],
  ['hidden phone', { ...policy, fields: { ...policy.fields, cellPhone: 'hidden' } }],
  ['blank SMS wording', { ...policy, smsConsent: '   ' }],
])('does not send under %s even if number-bound consent would pass', async (_state, current) => {
  getPolicy.mockResolvedValueOnce(current)
  expect(await sendSms(send)).toMatchObject({ ok: false, skipped: true })
  expect(store.canText).not.toHaveBeenCalled()
  expect(post).not.toHaveBeenCalled()
})

it('rechecks current policy after an earlier acceptance and fails closed when its store is unavailable', async () => {
  expect(await sendSms(send)).toMatchObject({ ok: true })
  getPolicy.mockRejectedValueOnce(new Error('fixture storage failure'))
  expect(await sendSms(send)).toMatchObject({ ok: false })
  expect(post).toHaveBeenCalledOnce()
})

it('posts a single TLS-protected adapter request with sender and the STOP instructions', async () => {
  expect(await sendSms(send)).toEqual({ ok: true, id: 'sms.1' })
  expect(post).toHaveBeenCalledWith('https://sms.example.test/send', expect.objectContaining({
    method: 'POST', redirect: 'error', cache: 'no-store', signal: expect.any(AbortSignal),
    body: JSON.stringify({ from, to, text: 'Shift tomorrow Reply STOP to opt out.' }),
    headers: { Authorization: 'Bearer unit-test-key', 'Content-Type': 'application/json', Accept: 'application/json' },
  }))
  expect(post).toHaveBeenCalledOnce()
})

it('maps form providers with HTTP Basic and a required acceptance value', async () => {
  vi.stubEnv('SMS_API_CONFIG', JSON.stringify({ format: 'form', auth: { username: 'sample' },
    fields: { from: 'From', to: 'To', text: 'Body' }, idPath: 'sid', successPath: 'state', successValue: 'queued' }))
  post.mockResolvedValueOnce(Response.json({ sid: 'accepted.1', state: 'queued' }, { status: 201 }))
  expect(await sendSms({ ...send, body: 'A & B + C' })).toEqual({ ok: true, id: 'accepted.1' })
  const init = post.mock.calls[0][1]
  expect(init.headers.Authorization).toBe('Basic ' + Buffer.from('sample:unit-test-key').toString('base64'))
  expect(init.headers['Content-Type']).toBe('application/x-www-form-urlencoded')
  expect(Object.fromEntries(new URLSearchParams(init.body))).toEqual({ From: from, To: to, Body: 'A & B + C Reply STOP to opt out.' })
})

it('maps JSON, header auth, numeric receipt and nested success, with no additional recipient', async () => {
  vi.stubEnv('SMS_API_CONFIG', JSON.stringify({ auth: { header: 'X-Sms-Token' },
    fields: { from: 'sender', to: 'target', text: 'message' }, idPath: 'data.id', successPath: 'data.ok', successValue: true }))
  post.mockResolvedValueOnce(Response.json({ data: { ok: true, id: 42 } }))
  expect(await sendSms(send)).toEqual({ ok: true, id: '42' })
  const init = post.mock.calls[0][1]
  expect(init.headers['X-Sms-Token']).toBe('unit-test-key')
  expect(init.headers.Authorization).toBeUndefined()
  expect(JSON.parse(init.body)).toEqual({ sender: from, target: to, message: 'Shift tomorrow Reply STOP to opt out.' })
})

it.each([{ ok: 'true' }, { ok: false }, null])('does not treat unconfirmed success as acceptance: %j', async data => {
  vi.stubEnv('SMS_API_CONFIG', '{"successPath":"ok","successValue":true}')
  post.mockResolvedValueOnce(Response.json(data))
  expect(await sendSms(send)).toMatchObject({ ok: false, unknown: true })
  expect(post).toHaveBeenCalledOnce()
})

it.each(['{', '{"format":"xml"}', '{"successPath":"status"}', '{"successValue":false}',
  '{"fields":{"from":"x","to":"x","text":"body"}}', '{"auth":{"header":"Host"}}',
  '{"auth":{"header":"Content-Type"}}', '{"auth":{"header":"Accept"}}', '{"auth":{"username":"bad:name"}}',
  '{"fields":{"to":"constructor","text":"message","from":"source"}}', '{"unknown":"fixture"}'])('rejects invalid mapping %s before contact lookup', async value => {
  vi.stubEnv('SMS_API_CONFIG', value)
  expect(await sendSms(send)).toMatchObject({ ok: false })
  expect(store.canText).not.toHaveBeenCalled()
  expect(post).not.toHaveBeenCalled()
})

function inbound(value: typeof stop, secretOverride = secret) {
  const body = JSON.stringify(value)
  const ts = String(Math.floor(Date.now() / 1000))
  return POST(new Request('https://app.example.test/api/delivery/sms', {
    method: 'POST', body, headers: { 'Content-Type': 'application/json', 'X-PW-Timestamp': ts,
      'X-PW-Signature': 'v1=' + createHmac('sha256', secretOverride).update(`pw-sms-event-v1.${ts}.${body}`).digest('hex') },
  }))
}

it('only accepts authentic STOP events bound to the configured sending number, even after disabling sends', async () => {
  vi.stubEnv('SMS_ENABLED', 'false')
  expect((await inbound(stop, 'other-local-test-fixture')).status).toBe(401)
  expect((await inbound({ ...stop, to: '+12025550162' })).status).toBe(400)
  expect(store.applySmsStop).not.toHaveBeenCalled()
  expect((await inbound(stop)).status).toBe(200)
  expect(store.applySmsStop).toHaveBeenCalledExactlyOnceWith(stop)
})
