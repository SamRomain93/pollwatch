import { readFileSync } from 'node:fs'
import { createHmac } from 'node:crypto'
import type { RequestOptions } from 'node:https'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { POST } from '@/app/api/cron/webhooks/route'
import { deliverBatch } from './webhook-runner'
import { classifyStatus, envelope, isPublicIpv4, parseWebhookUrl, resolveWebhook, sendWebhook, signWebhook, type ClaimedEvent } from './webhook'

const mock = vi.hoisted(() => ({ runCron: vi.fn(), httpsRequest: vi.fn() }))
vi.mock('./webhook-cron', () => mock)
vi.mock('node:https', () => ({ request: mock.httpsRequest }))

const url = 'https://hooks.example.com/path'
const secret = 'example-only-webhook-secret-with-more-than-32-bytes'
const headers = { authorization: 'Bearer scheduler-test-secret' }
const request = (auth?: Record<string, string>) => new Request('https://example.test/api/cron/webhooks?url=https://other.example.com', { method: 'POST', headers: auth })
const event = { id: '11111111-2222-4333-8444-555555555555', kind: 'assignment.changed' as const, occurredAt: new Date('2026-12-01T20:00:00Z'), attempts: 1, claimId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }

beforeEach(() => vi.resetAllMocks())
afterEach(() => vi.unstubAllEnvs())

describe('operator-only webhook delivery', () => {
  it('refuses an unauthenticated invocation and never takes the receiver from the request', async () => {
    vi.stubEnv('CRON_SECRET', '')
    expect((await POST(request(headers))).status).toBe(503)
    vi.stubEnv('CRON_SECRET', 'scheduler-test-secret')
    expect((await POST(request())).status).toBe(401)
    expect(mock.runCron).not.toHaveBeenCalled()
    vi.stubEnv('POLLWATCHER_WEBHOOK_URL', url)
    vi.stubEnv('POLLWATCHER_WEBHOOK_SECRET', secret)
    mock.runCron.mockResolvedValue({ delivered: 0 })
    expect((await POST(request(headers))).status).toBe(200)
    expect(mock.runCron).toHaveBeenCalledExactlyOnceWith(url, secret)
  })

  it('rejects unsafe URLs and nonpublic or mixed DNS answers', async () => {
    for (const unsafe of ['http://hooks.example.com', 'https://127.1/', 'https://[::1]/', 'https://hooks.local/', 'https://hooks.example.com:444/', 'https://alice@hooks.example.com/', 'https://hooks.example.com/?token=x', 'https://hooks.example.com/#fragment']) {
      expect(() => parseWebhookUrl(unsafe)).toThrow()
    }
    for (const address of ['0.0.0.0', '10.34.0.1', '100.100.100.200', '127.0.1.1', '169.254.169.254', '168.63.129.16', '192.168.1.1', '172.31.255.255', '198.18.1.1', '203.0.113.8', '224.0.0.1', '255.255.255.255', '::ffff:127.0.0.1']) {
      expect(isPublicIpv4(address)).toBe(false)
    }
    const endpoint = parseWebhookUrl(url)
    await expect(resolveWebhook(endpoint, async () => ['8.8.8.8', '127.0.0.1'])).rejects.toThrow()
    const resolved = await resolveWebhook(endpoint, async (hostname) => {
      expect(hostname).toBe('hooks.example.com')
      return ['8.8.8.8', '1.1.1.1']
    })
    expect(resolved.address).toBe('8.8.8.8')
    const callback = vi.fn()
    resolved.lookup('hooks.example.com', { family: 4 }, callback)
    expect(callback).toHaveBeenCalledExactlyOnceWith(null, '8.8.8.8', 4)
    resolved.lookup('other.example.com', { family: 4 }, callback)
    expect(callback.mock.lastCall?.[0]).toBeInstanceOf(Error)
    expect(classifyStatus(302)).toBe('discard')
    expect(classifyStatus(429)).toBe('retry')
    expect(classifyStatus(503)).toBe('retry')
    expect(classifyStatus(204)).toBe('success')
  })

  it('signs the exact minimal UTF-8 bytes without assignment or volunteer identifiers', () => {
    const body = envelope({ ...event, volunteerId: 'private', shiftId: 'secret', electionId: 'hidden' } as typeof event)
    const timestamp = '1796155200'
    expect(JSON.parse(body)).toEqual({ version: 1, id: event.id, type: 'assignment.changed', occurredAt: '2026-12-01T20:00:00.000Z' })
    const expected = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')
    expect(signWebhook(body, timestamp, secret)).toBe(`v1=${expected}`)
    expect(signWebhook(body + '\n', timestamp, secret)).not.toBe(`v1=${expected}`)
  })

  it('uses the pinned IPv4 socket lookup, verifies receiver TLS, and stops at redirect headers', async () => {
    const target = await resolveWebhook(parseWebhookUrl(url), async () => ['8.8.8.8'])
    const destroy = vi.fn()
    const end = vi.fn()
    mock.httpsRequest.mockImplementation((_options, onResponse) => {
      queueMicrotask(() => onResponse({ statusCode: 307, headers: { location: 'https://other.example.com' }, destroy }))
      return { end, on: vi.fn() }
    })
    expect(await sendWebhook(target, secret, event)).toBe('discard')
    expect(mock.httpsRequest).toHaveBeenCalledTimes(1)
    const options: RequestOptions = mock.httpsRequest.mock.calls[0][0]
    expect(options).toMatchObject({
      hostname: 'hooks.example.com', servername: 'hooks.example.com', rejectUnauthorized: true,
      lookup: target.lookup, family: 4, agent: false, port: 443, method: 'POST', path: '/path',
    })
    expect(options.signal).toBeInstanceOf(AbortSignal)
    expect(options.headers).toMatchObject({ 'X-PollWatcher-Delivery': event.id })
    expect(end).toHaveBeenCalledExactlyOnceWith(envelope(event))
    expect(destroy).toHaveBeenCalledOnce()
  })

  it('claims only one bounded batch and distinguishes success, retry, permanent rejection and exhausted attempts', async () => {
    const claims = [event, { ...event, id: 'retry', attempts: 2 }, { ...event, id: 'discard' }, { ...event, id: 'exhausted', attempts: 6 }]
    const claim = vi.fn(async () => claims)
    const finish = vi.fn(async () => true)
    const send = vi.fn(async (claimed: ClaimedEvent) => {
      if (claimed.id === 'retry') throw new Error('transient')
      if (claimed.id === 'exhausted') return 'retry' as const
      return claimed.id === 'discard' ? 'discard' as const : 'success' as const
    })
    expect(await deliverBatch('destination', claim, send, finish)).toEqual({ delivered: 1, retrying: 1, discarded: 2, leaseLost: 0 })
    expect(claim).toHaveBeenCalledExactlyOnceWith('destination', 8)
    expect(finish).toHaveBeenCalledWith(claims[0], 'success', 0)
    expect(finish).toHaveBeenCalledWith(claims[1], 'retry', 120)
    expect(finish).toHaveBeenCalledWith(claims[2], 'discard', 0)
    expect(finish).toHaveBeenCalledWith(claims[3], 'discard', 0)
  })

  it('uses assignment and election triggers while keeping event storage free of subject identifiers', () => {
    const sql = readFileSync(new URL('../../../drizzle/0021_integrations.sql', import.meta.url), 'utf8')
    expect(sql).toMatch(/AFTER (?:INSERT|UPDATE|DELETE) ON public\.shift_assignments/)
    expect(sql).toMatch(/AFTER (?:INSERT|UPDATE|DELETE) ON public\.elections/)
    expect(sql).toContain('JOIN public.volunteers') // Ignore FK cascades from volunteer erasure.
    expect(sql).toContain('INSERT INTO public.integration_webhook_outbox (kind, destination, occurred_at)')
    for (const table of ['integration_api_keys', 'integration_webhook_capture', 'integration_webhook_outbox']) {
      expect(sql).toContain(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY`)
    }
    expect(sql).toMatch(/FROM PUBLIC;/)
    expect(sql).toMatch(/ARRAY\['anon', 'authenticated'\]/)
  })
})
