import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ORG } from '../config'

import {
  getCampaignCommanderStatus,
  sendEmail,
  type EmailMessage,
} from './email'

const message: EmailMessage = {
  to: 'volunteer@example.com',
  toName: 'Ada',
  subject: 'Your shift',
  html: '<p>Hi</p>',
  text: 'Hi',
}

const envKeys = [
  'EMAIL_PROVIDER',
  'RESEND_API_KEY',
  'CAMPAIGN_COMMANDER_TRANSACTIONAL_KEY',
  'VERCEL_ENV',
  'SITE_URL',
  'EMAIL_FROM',
  'EMAIL_FROM_NAME',
  'EMAIL_REPLY_TO',
] as const

describe('sendEmail provider selection', () => {
  const saved: Partial<Record<(typeof envKeys)[number], string | undefined>> = {}

  beforeEach(() => {
    for (const key of envKeys) {
      saved[key] = process.env[key]
      delete process.env[key]
    }
    process.env.EMAIL_FROM = 'sender@example.test'
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'info').mockImplementation(() => {})
  })

  afterEach(() => {
    for (const key of envKeys) {
      if (saved[key] === undefined) delete process.env[key]
      else process.env[key] = saved[key]
    }
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  function runTimersImmediately(onWait?: (ms: number) => void) {
    const real = global.setTimeout
    vi.spyOn(global, 'setTimeout').mockImplementation(((handler: TimerHandler, ms?: number) => {
      if (typeof ms === 'number') onWait?.(ms)
      return real(handler, 0)
    }) as typeof setTimeout)
  }

  function stubFetch(status: number, body: unknown, headers?: Record<string, string>) {
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>()
    fetchMock.mockResolvedValue(
      new Response(typeof body === 'string' ? body : JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json', ...headers },
      }),
    )
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }

  it('prints the message when EMAIL_PROVIDER is unset', async () => {
    delete process.env.EMAIL_PROVIDER
    delete process.env.RESEND_API_KEY
    delete process.env.VERCEL_ENV

    const fetchMock = stubFetch(200, { id: 'should-not-send' })
    const result = await sendEmail(message)

    expect(result).toEqual({ ok: true, id: 'console' })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(console.info).toHaveBeenCalled()
  })

  it('prints the message when EMAIL_PROVIDER is console', async () => {
    process.env.EMAIL_PROVIDER = 'console'
    process.env.RESEND_API_KEY = 're_present'
    process.env.VERCEL_ENV = 'development'

    const fetchMock = stubFetch(200, { id: 'should-not-send' })
    const result = await sendEmail(message)

    expect(result).toEqual({ ok: true, id: 'console' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each(['resend', 'campaign-commander'])('does not fall back to the public mailbox when %s has no sender', async (provider) => {
    process.env.EMAIL_PROVIDER = provider
    process.env.RESEND_API_KEY = 'fixture'
    process.env.CAMPAIGN_COMMANDER_TRANSACTIONAL_KEY = 'fixture'
    delete process.env.EMAIL_FROM
    const post = stubFetch(200, { id: 'not-sent' })
    expect(await sendEmail(message)).toMatchObject({ ok: false, error: expect.stringContaining('EMAIL_FROM') })
    expect(post).not.toHaveBeenCalled()
  })

  it('posts confirmation-shaped mail to Resend', async () => {
    process.env.EMAIL_PROVIDER = 'resend'
    process.env.RESEND_API_KEY = 're_test_key'
    process.env.EMAIL_FROM = 'sender@example.test'
    process.env.EMAIL_FROM_NAME = 'Other Sender'
    process.env.EMAIL_REPLY_TO = 'organizers@example.test'

    const fetchMock = stubFetch(200, { id: 're_123' })
    const result = await sendEmail({ ...message, attachments: [{ name: 'roster.csv', content: 'a,b' }] })

    expect(result).toEqual({ ok: true, id: 're_123' })
    expect(fetchMock).toHaveBeenCalledOnce()
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://api.resend.com/emails')
    if (!init) throw new Error('expected a request init')
    expect(init.headers).toMatchObject({ authorization: 'Bearer re_test_key' })
    const body = JSON.parse(String(init.body))
    expect(body.from).toBe(`${ORG.name} <sender@example.test>`)
    expect(body.reply_to).toBe('organizers@example.test')
    expect(body.to).toEqual(['volunteer@example.com'])
    expect(body.subject).toBe('Your shift')
    expect(body.attachments).toEqual([
      { filename: 'roster.csv', content: Buffer.from('a,b', 'utf8').toString('base64') },
    ])
  })

  it('returns an error when Resend is selected and the key is missing', async () => {
    process.env.EMAIL_PROVIDER = 'resend'
    delete process.env.RESEND_API_KEY

    const fetchMock = stubFetch(200, { id: 'nope' })
    const result = await sendEmail(message)

    expect(result).toEqual({ ok: false, error: 'RESEND_API_KEY is not set.' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('retries a rate-limited Resend response and then sends', async () => {
    process.env.EMAIL_PROVIDER = 'resend'
    process.env.RESEND_API_KEY = 're_test_key'

    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>()
    fetchMock
      .mockResolvedValueOnce(
        new Response('slow down', { status: 429, headers: { 'retry-after': '0.001' } }),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 're_after_retry' }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const result = await sendEmail(message)

    expect(result).toEqual({ ok: true, id: 're_after_retry' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('does not retry a Resend rejection', async () => {
    process.env.EMAIL_PROVIDER = 'resend'
    process.env.RESEND_API_KEY = 're_test_key'

    const fetchMock = stubFetch(422, 'invalid from address')
    const result = await sendEmail(message)

    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toContain('Resend 422')
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it.each(['production', 'preview', 'development'])('rejects unknown providers in %s even with keys', async (env) => {
    process.env.EMAIL_PROVIDER = 'unsupported'
    process.env.VERCEL_ENV = env
    process.env.RESEND_API_KEY = 're_test_key'
    process.env.CAMPAIGN_COMMANDER_TRANSACTIONAL_KEY = 'cc_test_key'
    const fetchMock = stubFetch(200, {})
    expect((await sendEmail(message)).ok).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(console.info).not.toHaveBeenCalled()
  })

  it('does not send from a preview with no provider selected', async () => {
    process.env.VERCEL_ENV = 'preview'
    const fetchMock = stubFetch(200, {})
    expect((await sendEmail(message)).ok).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(console.info).not.toHaveBeenCalled()
  })

  it('uses Campaign Commander only when explicitly selected', async () => {
    process.env.EMAIL_PROVIDER = 'campaign-commander'
    process.env.RESEND_API_KEY = 're_should_not_be_used'
    process.env.CAMPAIGN_COMMANDER_TRANSACTIONAL_KEY = 'cc_test_key'
    process.env.EMAIL_FROM = 'sender@example.test'
    process.env.EMAIL_FROM_NAME = 'Other Sender'
    process.env.EMAIL_REPLY_TO = 'organizers@example.test'
    process.env.VERCEL_ENV = 'preview'

    const fetchMock = stubFetch(200, { id: 'cc_123' })
    const result = await sendEmail({ ...message, attachments: [{ name: 'roster.csv', content: 'a,b' }] })

    expect(result).toEqual({ ok: true, id: 'cc_123' })
    expect(fetchMock).toHaveBeenCalledOnce()
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://www.campaigncommanderapp.com/api/v1/email/transactional')
    if (!init) throw new Error('expected a request init')
    expect(init.headers).toMatchObject({
      Authorization: 'Bearer cc_test_key',
      'Content-Type': 'application/json',
    })
    expect(init.headers).not.toHaveProperty('Idempotency-Key')
    const body = JSON.parse(String(init.body))
    expect(body).toEqual({
      from: `${ORG.name} <sender@example.test>`,
      reply_to: 'organizers@example.test',
      to: ['volunteer@example.com'],
      subject: 'Your shift',
      html: '<p>Hi</p>',
      text: 'Hi',
      attachments: [{ filename: 'roster.csv', content: Buffer.from('a,b', 'utf8').toString('base64') }],
    })
    expect(console.info).not.toHaveBeenCalled()
    expect(console.error).not.toHaveBeenCalled()
  })

  it('respects the selected Resend transport when both providers have keys', async () => {
    process.env.EMAIL_PROVIDER = 'resend'
    process.env.RESEND_API_KEY = 're_test_key'
    process.env.CAMPAIGN_COMMANDER_TRANSACTIONAL_KEY = 'cc_test_key'
    const fetchMock = stubFetch(200, { id: 'resend' })
    expect(await sendEmail(message)).toEqual({ ok: true, id: 'resend' })
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.resend.com/emails')
  })
  it('treats a blank Campaign Commander key as unset', async () => {
    process.env.CAMPAIGN_COMMANDER_TRANSACTIONAL_KEY = '   '
    delete process.env.EMAIL_PROVIDER
    delete process.env.RESEND_API_KEY

    const fetchMock = stubFetch(200, { id: 'should-not-send' })
    const result = await sendEmail(message)

    expect(result).toEqual({ ok: true, id: 'console' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('trims the selected provider key', async () => {
    process.env.EMAIL_PROVIDER = 'campaign-commander'
    delete process.env.RESEND_API_KEY
    process.env.CAMPAIGN_COMMANDER_TRANSACTIONAL_KEY = '  cc_trimmed  '

    const fetchMock = stubFetch(200, { id: 'cc_default' })
    const result = await sendEmail(message)

    expect(result).toEqual({ ok: true, id: 'cc_default' })
    const init = fetchMock.mock.calls[0][1]
    expect(init?.headers).toMatchObject({ Authorization: 'Bearer cc_trimmed' })
  })

  it('fails when EMAIL_PROVIDER is campaign-commander and the key is missing', async () => {
    process.env.EMAIL_PROVIDER = 'campaign-commander'
    delete process.env.CAMPAIGN_COMMANDER_TRANSACTIONAL_KEY
    process.env.RESEND_API_KEY = 're_should_not_fallback'
    process.env.VERCEL_ENV = 'preview'

    const fetchMock = stubFetch(200, { id: 'nope' })
    const result = await sendEmail(message)

    expect(result).toEqual({ ok: false, error: 'CAMPAIGN_COMMANDER_TRANSACTIONAL_KEY is not set.' })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(console.info).not.toHaveBeenCalled()
    expect(console.error).toHaveBeenCalledWith(
      '[email] CAMPAIGN_COMMANDER_TRANSACTIONAL_KEY is not set.',
    )
  })

  it('reports the refusal by status only and does not retry', async () => {
    process.env.EMAIL_PROVIDER = 'campaign-commander'
    process.env.CAMPAIGN_COMMANDER_TRANSACTIONAL_KEY = 'cc_test_key'

    const fetchMock = stubFetch(402, { error: 'Insufficient balance' })
    const result = await sendEmail(message)

    expect(result).toEqual({ ok: false, error: 'Campaign Commander 402' })
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(console.error).toHaveBeenCalledWith(
      '[email] Campaign Commander 402',
    )
    expect(console.info).not.toHaveBeenCalled()
  })

  it('does not log plain-text error bodies', async () => {
    process.env.EMAIL_PROVIDER = 'campaign-commander'
    process.env.CAMPAIGN_COMMANDER_TRANSACTIONAL_KEY = 'cc_test_key'

    const fetchMock = stubFetch(422, 'from is not a verified sender')
    const result = await sendEmail(message)

    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toBe('Campaign Commander 422')
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(console.error).not.toHaveBeenCalledWith(expect.stringContaining('from is not a verified sender'))
  })

  it('discards reflected identity, account links and credentials from diagnostics', async () => {
    vi.stubEnv('EMAIL_PROVIDER', 'campaign-commander')
    const credential = 'fixture-private-cc-key'
    vi.stubEnv('CAMPAIGN_COMMANDER_TRANSACTIONAL_KEY', credential)
    stubFetch(422, { error: `<img> ${credential}\ncontact@example.test Taylor Example 2025550100 https://example.test/reset` })
    const result = await sendEmail(message)
    expect(result).toEqual({ ok: false, error: 'Campaign Commander 422' })
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toMatch(/Taylor|2025550100|reset|contact@example/)
    expect(console.error).not.toHaveBeenCalledWith(expect.stringContaining(credential))
  })

  it('retries a rate-limited Campaign Commander response and then sends', async () => {
    process.env.EMAIL_PROVIDER = 'campaign-commander'
    process.env.CAMPAIGN_COMMANDER_TRANSACTIONAL_KEY = 'cc_test_key'

    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>()
    fetchMock
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'Rate limit exceeded' }), {
          status: 429,
          headers: { 'retry-after': '0.001', 'content-type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'cc_after_retry' }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const result = await sendEmail(message)

    expect(result).toEqual({ ok: true, id: 'cc_after_retry' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(console.error).not.toHaveBeenCalled()
  })

  it('uses the configured organizer name even when a legacy name variable is present', async () => {
    process.env.EMAIL_PROVIDER = 'campaign-commander'
    process.env.CAMPAIGN_COMMANDER_TRANSACTIONAL_KEY = 'cc_test_key'
    process.env.EMAIL_FROM = 'sender@example.test'
    process.env.EMAIL_FROM_NAME = 'Other Sender'

    const fetchMock = stubFetch(200, { id: 'cc_named' })
    const result = await sendEmail(message)

    expect(result).toEqual({ ok: true, id: 'cc_named' })
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body))
    expect(body.from).toBe(`${ORG.name} <sender@example.test>`)
  })

  it('retries a timed-out Campaign Commander request and then sends', async () => {
    process.env.EMAIL_PROVIDER = 'campaign-commander'
    process.env.CAMPAIGN_COMMANDER_TRANSACTIONAL_KEY = 'cc_test_key'
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    const waits: number[] = []
    runTimersImmediately((ms) => waits.push(ms))

    const timedOut = new Error('The operation was aborted due to timeout')
    timedOut.name = 'TimeoutError'
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>()
    fetchMock
      .mockRejectedValueOnce(timedOut)
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'cc_after_timeout' }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const result = await sendEmail(message)

    expect(result).toEqual({ ok: true, id: 'cc_after_timeout' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(timeout).toHaveBeenCalledWith(25_000)
    const backoffs = waits.filter((ms) => ms > 0 && ms <= 5_000)
    expect(backoffs.length).toBeGreaterThan(0)
    expect(Math.max(...backoffs)).toBeLessThanOrEqual(5_000)
    expect(console.error).not.toHaveBeenCalled()
  })

  it('retries an aborted Resend request and then sends', async () => {
    process.env.EMAIL_PROVIDER = 'resend'
    process.env.RESEND_API_KEY = 're_test_key'
    runTimersImmediately()

    const cause = new Error('The operation was aborted')
    cause.name = 'AbortError'
    const wrapped = new TypeError('fetch failed')
    wrapped.cause = cause
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>()
    fetchMock
      .mockRejectedValueOnce(wrapped)
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 're_after_abort' }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const result = await sendEmail(message)

    expect(result).toEqual({ ok: true, id: 're_after_abort' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.resend.com/emails')
  })

  it('stops after bounded timeout retries', async () => {
    process.env.EMAIL_PROVIDER = 'campaign-commander'
    process.env.CAMPAIGN_COMMANDER_TRANSACTIONAL_KEY = 'cc_test_key'
    runTimersImmediately()

    const timedOut = new Error('The operation was aborted due to timeout')
    timedOut.name = 'TimeoutError'
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>()
    fetchMock.mockRejectedValue(timedOut)
    vi.stubGlobal('fetch', fetchMock)

    const result = await sendEmail(message)

    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toContain('Campaign Commander timeout')
    expect(fetchMock).toHaveBeenCalledTimes(4)
  })

  it('posts a confirmation cron send once', async () => {
    process.env.EMAIL_PROVIDER = 'campaign-commander'
    process.env.CAMPAIGN_COMMANDER_TRANSACTIONAL_KEY = 'cc_test_key'

    const fetchMock = stubFetch(500, { error: 'unavailable' })
    const result = await sendEmail(message, { maxAttempts: 1 })

    expect(result.ok).toBe(false)
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it('does not retry a Campaign Commander 403', async () => {
    process.env.EMAIL_PROVIDER = 'campaign-commander'
    process.env.CAMPAIGN_COMMANDER_TRANSACTIONAL_KEY = 'cc_test_key'

    const fetchMock = stubFetch(403, { error: 'Forbidden' })
    const result = await sendEmail(message)

    expect(result).toEqual({ ok: false, error: 'Campaign Commander 403' })
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it('caps backoff when the provider asks for a long pause', async () => {
    process.env.EMAIL_PROVIDER = 'campaign-commander'
    process.env.CAMPAIGN_COMMANDER_TRANSACTIONAL_KEY = 'cc_test_key'
    const waits: number[] = []
    runTimersImmediately((ms) => waits.push(ms))

    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>()
    fetchMock
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'slow down' }), {
          status: 429,
          headers: { 'retry-after': '120', 'content-type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'cc_capped' }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const result = await sendEmail(message)

    expect(result).toEqual({ ok: true, id: 'cc_capped' })
    const backoffs = waits.filter((ms) => ms > 0 && ms <= 5_000)
    expect(backoffs).toContain(5_000)
    expect(Math.max(...backoffs)).toBeLessThanOrEqual(5_000)
  })

  it('logs the Campaign Commander error after retries are exhausted', async () => {
    process.env.EMAIL_PROVIDER = 'campaign-commander'
    process.env.CAMPAIGN_COMMANDER_TRANSACTIONAL_KEY = 'cc_test_key'

    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>()
    // A new Response each attempt: a real fetch body can only be read once.
    fetchMock.mockImplementation(
      async () =>
        new Response(JSON.stringify({ error: 'Too many requests' }), {
          status: 500,
          headers: { 'retry-after': '0.001', 'content-type': 'application/json' },
        }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const result = await sendEmail(message)

    expect(result).toEqual({ ok: false, error: 'Campaign Commander 500' })
    expect(fetchMock).toHaveBeenCalledTimes(4)
    expect(console.error).toHaveBeenCalledWith('[email] Campaign Commander 500')
  })
})

describe('getCampaignCommanderStatus', () => {
  beforeEach(() => {
    vi.stubEnv('EMAIL_PROVIDER', 'campaign-commander')
    vi.stubEnv('CAMPAIGN_COMMANDER_TRANSACTIONAL_KEY', undefined)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('reads the status of a queued message by id', async () => {
    process.env.CAMPAIGN_COMMANDER_TRANSACTIONAL_KEY = 'test-key'
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>()
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ id: 'm1', status: 'failed', error_message: 'SES rejected' }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const result = await getCampaignCommanderStatus('m1')
    expect(result).toEqual({ ok: true, status: 'failed' })
    expect(fetchMock.mock.calls[0][0]).toBe('https://www.campaigncommanderapp.com/api/v1/email/transactional/m1')
    expect(fetchMock.mock.calls[0][1]?.method ?? 'GET').toBe('GET')
  })

  it('rejects unexpected status text without returning provider data', async () => {
    vi.stubEnv('CAMPAIGN_COMMANDER_TRANSACTIONAL_KEY','test-key')
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(Response.json({status:'Taylor Example', error_message:'2025550100'})))
    expect(await getCampaignCommanderStatus('m1')).toEqual({ok:false, error:'Campaign Commander status was not recognized.'})
  })

  it('reports a 404 as not found', async () => {
    process.env.CAMPAIGN_COMMANDER_TRANSACTIONAL_KEY = 'test-key'
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: 'Email not found' }), { status: 404 })))
    const result = await getCampaignCommanderStatus('missing')
    expect(result).toMatchObject({ ok: false, notFound: true })
  })

  it('does not call out without a key', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    expect((await getCampaignCommanderStatus('m1')).ok).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
// Unit tests exercise transport only; storage failures and suppression have their own suite.
vi.mock('./delivery-store', () => ({ isEmailSuppressed: async () => false, recordAccepted: async () => {} }))
