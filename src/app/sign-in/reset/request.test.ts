import { beforeEach, expect, it, vi } from 'vitest'
import { requestReset } from './actions'

const m = vi.hoisted(() => ({ preflight: vi.fn(), remove: vi.fn(), volunteer: vi.fn(), account: vi.fn(), insert: vi.fn(), send: vi.fn() }))
vi.mock('@/lib/auth/rate-limit', () => ({ checkRateLimit: async () => ({ allowed: true }), recordAttempt: vi.fn() }))
vi.mock('@/lib/auth/session', () => ({}))
vi.mock('@/lib/auth/set-password-token', () => ({}))
vi.mock('@/lib/url', () => ({ siteUrl: async () => 'https://example.test' }))
vi.mock('@/lib/notify/email', () => ({ sendEmail: m.send, preflightEmail: m.preflight }))
vi.mock('@/lib/db', () => ({ db: {
  query: { volunteers: { findFirst: m.volunteer }, users: { findFirst: m.account } },
  delete: () => ({ where: m.remove }), insert: () => ({ values: m.insert }),
} }))

const email = 'shared@example.test'
function request(admin: boolean) {
  const data = new FormData()
  data.set('email', email)
  if (admin) data.set('admin', 'on')
  return requestReset({ status: 'idle' }, data)
}

beforeEach(() => {
  vi.resetAllMocks()
  m.send.mockResolvedValue({ ok: true })
  m.volunteer.mockResolvedValue({ id: 'volunteer', firstName: 'Test' })
  m.account.mockResolvedValue({ id: 'admin', username: 'manager' })
})

it('selects the independent staff account, never a registration sharing its address', async () => {
  const state = await request(true)
  expect(m.volunteer).not.toHaveBeenCalled()
  expect(m.insert).toHaveBeenCalledWith(expect.objectContaining({ userId: 'admin', purpose: 'password_reset' }))
  expect(m.send).toHaveBeenCalledTimes(1)
  m.account.mockResolvedValue(undefined)
  expect(await request(true)).toEqual(state)
  expect(m.send).toHaveBeenCalledTimes(1)
})

it('keeps an unactivated volunteer on the volunteer path', async () => {
  m.account.mockResolvedValue(undefined)
  expect(await request(false)).toEqual({ status: 'sent', email })
  expect(m.insert).toHaveBeenCalledWith(expect.objectContaining({ volunteerId: 'volunteer', purpose: 'confirm_email' }))
  expect(m.send).toHaveBeenCalledTimes(1)
})

it.each([true, false])('keeps the generic reply without rotating links when mail is blocked (staff: %s)', async (staff) => {
  m.preflight.mockResolvedValue({ ok: false, suppressed: true, error: 'Blocked' })
  if (!staff) m.account.mockResolvedValue(undefined)
  expect(await request(staff)).toEqual({ status: 'sent', email })
  expect(m.remove).not.toHaveBeenCalled()
  expect(m.insert).not.toHaveBeenCalled()
  expect(m.send).not.toHaveBeenCalled()
})
