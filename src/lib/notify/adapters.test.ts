import { createHmac } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { emailSetup, sendEmail } from './email'

const message = { to: 'demo@example.test', subject: 'Demo', text: 'Hi', html: '<p>Hi</p>' }
const secret = 'a'.repeat(48)
const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>()

beforeEach(() => {
  vi.stubEnv('EMAIL_PROVIDER', 'api')
  vi.stubEnv('EMAIL_FROM', 'sender@example.test')
  vi.stubEnv('EMAIL_API_URL', 'https://sender.example.test/send')
  vi.stubEnv('EMAIL_API_KEY', '')
  vi.stubEnv('EMAIL_API_CONFIG', '{"auth":{"type":"oauth2"},"idPath":"id"}')
  vi.stubEnv('EMAIL_OAUTH_TOKEN_URL', 'https://auth.example.test/token')
  vi.stubEnv('EMAIL_OAUTH_CLIENT_ID', 'client:with space')
  vi.stubEnv('EMAIL_OAUTH_CLIENT_SECRET', 'secret+with space')
  vi.stubEnv('EMAIL_OAUTH_REFRESH_TOKEN', 'refresh+input')
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

it('dry validates OAuth without contacting the token endpoint', () => {
  expect(emailSetup()).toMatchObject({ ok: true })
  expect(fetchMock).not.toHaveBeenCalled()
})

it('refreshes OAuth once for concurrent requests, reuses the token and refreshes it at expiry', async () => {
  vi.stubEnv('EMAIL_OAUTH_REFRESH_TOKEN', 'concurrent+input')
  const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000)
  fetchMock.mockImplementation(async (url) => url.includes('/token')
    ? Response.json({ token_type: 'Bearer', access_token: 'access.test', expires_in: 120, refresh_token: 'rotated+token' })
    : Response.json({ id: 'receipt' }, { status: 202 }))
  const send = () => sendEmail(message)
  expect(await Promise.all([send(), send()])).toEqual([{ ok: true, id: 'receipt' }, { ok: true, id: 'receipt' }])
  expect(fetchMock).toHaveBeenCalledTimes(3)
  const [tokenUrl, tokenInit] = fetchMock.mock.calls[0]
  expect(tokenUrl).toBe('https://auth.example.test/token')
  expect(tokenInit).toMatchObject({ method: 'POST', redirect: 'error', cache: 'no-store', signal: expect.any(AbortSignal), headers: {
    Authorization: ['Basic', Buffer.from('client%3Awith+space:secret%2Bwith+space').toString('base64')].join(' '),
    'Content-Type': 'application/x-www-form-urlencoded',
  } })
  expect(Object.fromEntries(new URLSearchParams(String(tokenInit?.body)))).toEqual({ grant_type: 'refresh_token', refresh_token: 'concurrent+input' })
  expect(fetchMock.mock.calls[1][1]?.headers).toMatchObject({ Authorization: 'Bearer access.test' })
  now.mockReturnValue(1_125_000)
  await send()
  expect(new URLSearchParams(String(fetchMock.mock.calls[3][1]?.body)).get('refresh_token')).toBe('rotated+token')
})

it('rejects unsafe endpoints or invalid token responses without submitting a message or reflecting secrets', async () => {
  for (const url of ['http://auth.example.test/token', 'https://user:secret@auth.example.test/token', 'https://auth.example.test/token#']) {
    vi.stubEnv('EMAIL_OAUTH_TOKEN_URL', url)
    expect(emailSetup().ok).toBe(false)
    expect((await sendEmail(message)).ok).toBe(false)
  }
  expect(fetchMock).not.toHaveBeenCalled()
  vi.stubEnv('EMAIL_OAUTH_TOKEN_URL', 'https://auth.example.test/token')
  fetchMock.mockResolvedValue(Response.json({ token_type: 'Magic', access_token: 'private-test' }))
  expect(await sendEmail(message)).toEqual({ ok: false, error: 'Email OAuth token refresh failed.' })
  expect(fetchMock).toHaveBeenCalledOnce()
})

it('signs the timestamp and exact encoded body, never exposing the signing secret', async () => {
  vi.stubEnv('EMAIL_API_SIGNING_SECRET', secret)
  vi.stubEnv('EMAIL_API_CONFIG', '{"auth":{"type":"hmac"},"format":"form","body":{"to":"{{to}}","subject":"{{subject}}","text":"{{text}}"}}')
  fetchMock.mockResolvedValue(new Response(null, { status: 202 }))
  expect(await sendEmail(message)).toEqual({ ok: true })
  const [, init] = fetchMock.mock.calls[0]
  const headers = new Headers(init?.headers)
  const timestamp = headers.get('x-pw-timestamp')
  expect(timestamp).toMatch(/^\d{10}$/)
  expect(headers.get('x-pw-signature')).toBe('v1=' + createHmac('sha256', secret).update(`pw-mail-send-v1.${timestamp}.${init?.body}`).digest('hex'))
  expect(headers.has('authorization')).toBe(false)
  expect(JSON.stringify(init)).not.toContain(secret)
  expect(init?.redirect).toBe('error')
})

it('fails closed for multipart signatures and manually configured proof headers', async () => {
  vi.stubEnv('EMAIL_API_SIGNING_SECRET', secret)
  for (const config of [
    '{"auth":{"type":"hmac"},"format":"multipart"}',
    '{"auth":{"type":"hmac"},"headers":{"X-PW-Signature":"overridden"}}',
    '{"auth":{"type":"oauth2"},"headers":{"authorization":"overridden"}}',
  ]) {
    vi.stubEnv('EMAIL_API_CONFIG', config)
    expect(emailSetup().ok).toBe(false)
    expect((await sendEmail(message)).ok).toBe(false)
  }
  expect(fetchMock).not.toHaveBeenCalled()
})
// Unit tests exercise transport only; storage failures and suppression have their own suite.
vi.mock('./delivery-store', () => ({ isEmailSuppressed: async () => false }))
