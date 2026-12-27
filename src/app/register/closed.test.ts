import { expect, it, vi } from 'vitest'
const m = vi.hoisted(() => ({ insert: vi.fn(), nextElection: vi.fn(), getPolicy: vi.fn(), sendEmail: vi.fn(), deliverConfirmation: vi.fn() }))
vi.mock('@/lib/db', () => ({ db: { insert: m.insert } }))
vi.mock('@/lib/queries/elections', () => ({ nextElection: m.nextElection }))
vi.mock('@/lib/notify/email', () => ({ sendEmail: m.sendEmail }))
vi.mock('@/lib/notify/confirmations', () => ({ deliverConfirmation: m.deliverConfirmation }))
vi.mock('@/lib/policy', () => ({ getPolicy: m.getPolicy }))
vi.mock('@/lib/auth/dal', () => ({ requireUser: vi.fn().mockResolvedValue({ userId: 'admin', email: 'admin@example.test' }) }))
import { attachVolunteerProfile, register } from './actions'
import { createDraft } from '@/lib/policy/model'
it('refuses legacy public registration POSTs when only interest is available, without mail or writes', async () => {
  m.nextElection.mockResolvedValue(null)
  m.getPolicy.mockResolvedValue({ ...createDraft(), interestOpen: true, reviewed: true, jurisdiction: 'Exampleton', contactEmail: 'office@example.test', privacyNotice: 'Privacy notice', terms: 'Terms', revision: 'reviewed-revision' })
  const result = await register({ status: 'idle' }, new FormData())
  expect(result.errors?._form).toContain('interest list')
  expect(m.insert).not.toHaveBeenCalled()
  expect(m.sendEmail).not.toHaveBeenCalled()
  expect(m.deliverConfirmation).not.toHaveBeenCalled()
})
it('refuses open-election direct registration and signed-in profile attachment before setup', async () => {
  m.nextElection.mockResolvedValue({ id: 'example-election' })
  m.getPolicy.mockResolvedValue(null)
  for (const action of [register, attachVolunteerProfile]) {
    const result = await action({ status: 'idle' }, new FormData())
    expect(result.errors?._form).toContain('not open')
    expect(result.errors?._form).not.toContain('interest list')
  }
  expect(m.insert).not.toHaveBeenCalled()
  expect(m.deliverConfirmation).not.toHaveBeenCalled()
})
