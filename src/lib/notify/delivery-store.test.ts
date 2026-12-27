import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { applyMailEvent, applySmsStop, canText } from './delivery-store'
import type { MailEvent } from './delivery'

// The writer under test is real; only the pg driver is a fixture. This verifies
// bind/transaction/control flow, not native migration or PostgreSQL semantics.
const pg = vi.hoisted(() => {
  const query = vi.fn<(text: string, values?: unknown[]) => Promise<{ rows?: unknown[]; rowCount?: number }>>()
  const release = vi.fn()
  return { query, release }
})
vi.mock('pg', () => ({ Pool: class {
  on() {}
  async connect() { return pg }
  query = pg.query
} }))

const base: MailEvent = {
  source: 'source-1', eventId: 'evt.1', messageId: 'receipt.7', recipient: 'same@example.test', status: 'bounced',
}

beforeEach(() => {
  // This pg fixture is not the loopback database used by the native test runner.
  vi.stubEnv('DATABASE_SSL', undefined)
  vi.stubEnv('DATABASE_URL', 'postgresql://unused.example.test/fixture')
  pg.query.mockReset().mockResolvedValue({})
  pg.release.mockClear()
})
afterEach(() => vi.unstubAllEnvs())

it('does not claim an event for a different or not-yet-recorded recipient', async () => {
  pg.query.mockResolvedValueOnce({}).mockResolvedValueOnce({ rows: [] })
  expect(await applyMailEvent(base)).toBe('unmatched')
  expect(pg.query.mock.calls).toHaveLength(3)
  expect(pg.query.mock.calls[1]).toEqual([expect.stringContaining('FOR UPDATE'), [base.source, base.messageId, base.recipient]])
  expect(pg.query.mock.calls[2]).toEqual(['COMMIT'])
})

it('consumes the replay ID and applies a matching hard bounce in the same transaction; duplicates do not update', async () => {
  pg.query.mockResolvedValueOnce({}).mockResolvedValueOnce({ rows: [{ status: 'accepted' }] }).mockResolvedValueOnce({ rowCount: 1 })
  expect(await applyMailEvent(base)).toBe('applied')
  const calls = pg.query.mock.calls
  expect(calls[2]).toEqual([expect.stringContaining('ON CONFLICT'), ['mail', base.source, base.eventId, base.recipient]])
  expect(calls[3]).toEqual([expect.stringContaining('UPDATE public.notification_mail_deliveries'), [base.source, base.messageId, base.recipient, 'bounced']])
  expect(calls[4]).toEqual([expect.stringContaining('notification_mail_suppressions'), [base.recipient, 'bounced']])
  expect(calls[5]).toEqual(['COMMIT'])
  pg.query.mockClear().mockResolvedValueOnce({}).mockResolvedValueOnce({ rows: [{ status: 'bounced' }] }).mockResolvedValueOnce({ rowCount: 0 })
  expect(await applyMailEvent(base)).toBe('replay')
  expect(pg.query.mock.calls).toHaveLength(4)
  expect(pg.query.mock.calls[3]).toEqual(['COMMIT'])
})

it('does not roll back a hard bounce when a later delivery event appears', async () => {
  pg.query.mockResolvedValueOnce({}).mockResolvedValueOnce({ rows: [{ status: 'bounced' }] }).mockResolvedValueOnce({ rowCount: 1 })
  expect(await applyMailEvent({ ...base, eventId: 'evt.2', status: 'delivered' })).toBe('applied')
  expect(pg.query.mock.calls).toHaveLength(4)
  expect(pg.query.mock.calls[3]).toEqual(['COMMIT'])
})

it('rolls back STOP deduplication if storing the actual opt-out fails', async () => {
  pg.query.mockResolvedValueOnce({}).mockResolvedValueOnce({ rowCount: 1 }).mockRejectedValueOnce(new Error('fixture failure'))
  const event = { from: '+12025550174', to: '+12025550160', eventId: 'evt.stop', action: 'STOP' as const }
  await expect(applySmsStop(event)).rejects.toThrow('fixture failure')
  expect(pg.query.mock.calls[1]).toEqual([expect.stringContaining('notification_callback_events'), ['sms', event.to, event.eventId, event.from]])
  expect(pg.query.mock.calls[2]).toEqual([expect.stringContaining('notification_sms_stops'), [event.to, event.from]])
  expect(pg.query.mock.calls[3]).toEqual(['ROLLBACK'])
})

it('authorizes only a positive result for the current policy, exact stored phone and global STOP check', async () => {
  const volunteer = '73a43ab4-632e-4573-8c37-5ca8801a599c'
  const revision = '03cb6d27-ecbd-4d42-ab6c-386ee884631d'
  const policy = { key: 'intake.policy.v1', revision }
  pg.query.mockResolvedValueOnce({ rows: [{ allowed: false }] }).mockResolvedValueOnce({ rows: [{ allowed: true }] })
    .mockResolvedValueOnce({ rows: [] })
  expect(await canText(volunteer, '2025550174', '+12025550174', policy)).toBe(false)
  expect(await canText(volunteer, '2025550174', '+12025550174', policy)).toBe(true)
  expect(await canText(volunteer, '2025550174', '+12025550174', policy)).toBe(false)
  const [query, args] = pg.query.mock.calls[0]
  expect(args).toEqual([volunteer, '2025550174', '+12025550174', 'intake.policy.v1', revision])
  expect(query).toContain("value::jsonb ->> 'revision' = $5")
  expect(query).toContain('cell_phone = $2 AND sms_consent_phone = $2')
  expect(query).toContain('sms_consent_at <= now()')
  expect(query).toContain('NOT EXISTS (SELECT 1 FROM public.notification_sms_stops WHERE phone = $3)')
})
