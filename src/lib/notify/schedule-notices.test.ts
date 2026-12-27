import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { DEFAULT_BRAND } from '@/lib/brand/profile'
import { deliverScheduleNotices } from '@/lib/scheduling/notices'
import type { Notice } from '@/lib/scheduling/planner'

const m = vi.hoisted(() => ({ brand: vi.fn(), recipients: vi.fn(), blocked: vi.fn(), receipt: vi.fn() }))
vi.mock('@/lib/brand', () => ({ getBrandProfile: m.brand }))
vi.mock('@/lib/scheduling/storage', () => ({ loadNoticeRecipients: m.recipients }))
vi.mock('./delivery-store', () => ({ isEmailSuppressed: m.blocked, recordAccepted: m.receipt }))
const fetcher = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>()
const notices: Notice[] = [
  { personId: 'person-1', kind: 'closed', status: 'assignment', before: 'Old <site>', after: null },
  { personId: 'person-1', kind: 'changed', status: 'waitlist', before: 'Old time', after: 'New time' },
  { personId: 'person-2', kind: 'closed', status: 'assignment', before: 'Other site', after: null },
]

beforeEach(() => {
  vi.stubEnv('EMAIL_PROVIDER', 'resend')
  vi.stubEnv('EMAIL_FROM', 'sender@example.test')
  vi.stubEnv('RESEND_API_KEY', 'fixture-key')
  vi.stubEnv('EMAIL_DELIVERY_SOURCE', 'fixture-mail')
  vi.stubEnv('EMAIL_DELIVERY_WEBHOOK_SECRET', 'fixture-notification-secret-only')
  m.brand.mockReset().mockResolvedValue({ ...DEFAULT_BRAND, term: 'election observer', email: 'branding@example.test' })
  m.recipients.mockReset().mockResolvedValue([
    { id: 'person-1', email: 'Current@example.test', emailSuppressedAt: null },
    { id: 'person-2', email: 'blocked@example.test', emailSuppressedAt: null },
  ])
  m.blocked.mockReset().mockImplementation(async (email: string) => email.startsWith('blocked@'))
  m.receipt.mockReset().mockResolvedValue(undefined)
  fetcher.mockReset().mockImplementation(async () => Response.json({ id: 'receipt-1' }, { status: 202 }))
  vi.stubGlobal('fetch', fetcher)
})

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

it('groups committed notices per current recipient, leaves suppressions as follow-up, and counts acceptance only', async () => {
  expect(await deliverScheduleNotices(notices)).toEqual({ accepted: 1, skipped: 1, failed: 0, followUp: ['person-2'] })
  expect(m.recipients).toHaveBeenCalledExactlyOnceWith(['person-1', 'person-2'])
  expect(fetcher).toHaveBeenCalledOnce()
  const body = JSON.parse(String(fetcher.mock.calls[0][1]?.body))
  expect(body.to).toEqual(['Current@example.test'])
  expect(body.subject).toBe('Your election observer schedule changed')
  expect(body.html).toContain('Assignment canceled: Old &lt;site&gt;')
  expect(body.text).toContain('Waitlist entry changed')
  expect(body.text).toContain('New time')
  expect(body.reply_to).toBe('branding@example.test')
  expect(m.receipt).toHaveBeenCalledExactlyOnceWith('fixture-mail', 'receipt-1', 'current@example.test')
})
