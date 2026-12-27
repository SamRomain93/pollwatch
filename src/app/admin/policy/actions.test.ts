import { beforeEach, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  getAdminContext: vi.fn(),
  savePolicy: vi.fn(),
  revalidatePath: vi.fn(),
  writeAudit: vi.fn(),
}))
vi.mock('@/lib/auth/dal', () => ({ getAdminContext: m.getAdminContext }))
vi.mock('@/lib/policy', () => ({ savePolicy: m.savePolicy }))
vi.mock('next/cache', () => ({ revalidatePath: m.revalidatePath }))
vi.mock('@/lib/admin/audit', () => ({ writeAudit: m.writeAudit }))
vi.mock('@/lib/forms/rejections', () => ({ recordFormRejection: vi.fn() }))
import { createDraft } from '@/lib/policy/model'
import { saveIntakePolicy } from './actions'

const base = {
  ...createDraft(),
  jurisdiction: 'Exampleton',
  contactEmail: 'office@example.test',
  privacyNotice: 'Privacy notice',
  terms: 'Terms',
  eligibilityText: 'I qualify.',
  registrationConsent: 'I agree.',
}
function payload(overrides: Record<string, string> = {}) {
  const form = new FormData()
  const { fields } = base
  const details = Object.fromEntries(
    Object.entries(base).filter(([, value]) => typeof value === 'string'),
  ) as Record<string, string>
  for (const [key, value] of Object.entries({
    policyRevision: '',
    ...details,
    reviewed: 'on',
    registrationOpen: 'on',
    ...overrides,
  }))
    form.set(key, value)
  for (const [key, value] of Object.entries(fields)) form.set(`field.${key}`, value)
  return form
}

beforeEach(() => {
  vi.resetAllMocks()
  m.getAdminContext.mockResolvedValue({
    user: { userId: 'owner' },
    can: (name: string) => name === 'content.edit',
  })
  m.savePolicy.mockResolvedValue(true)
})

it('does not let a non-owner save policy from a direct action call', async () => {
  m.getAdminContext.mockResolvedValue({ user: { userId: 'super' }, can: () => false })
  expect(await saveIntakePolicy({}, payload())).toMatchObject({ ok: false })
  expect(m.savePolicy).not.toHaveBeenCalled()
})

it('rejects opening intake without complete reviewed notices', async () => {
  expect(await saveIntakePolicy({}, payload({ privacyNotice: '' }))).toMatchObject({ ok: false })
  expect(m.savePolicy).not.toHaveBeenCalled()
})

it('saves the allowlisted reviewed configuration and revalidates public surfaces', async () => {
  const form = payload({ pretendConsentAt: 'yesterday' })
  form.set('question.0.id', 'local-rules')
  form.set('question.0.label', 'I read the local rules.')
  form.set('question.0.mode', 'required')
  form.set('question.0.kind', 'attest')
  expect(await saveIntakePolicy({}, form)).toMatchObject({ ok: true })
  expect(m.savePolicy).toHaveBeenCalledWith(
    expect.objectContaining({
      questions: [
        { id: 'local-rules', label: 'I read the local rules.', mode: 'required', kind: 'attest' },
      ],
      interestOpen: false,
      registrationOpen: true,
    }),
    null,
    'owner',
  )
  expect(m.savePolicy.mock.calls[0]?.[0]).not.toHaveProperty('pretendConsentAt')
  expect(m.revalidatePath).toHaveBeenCalledWith('/privacy')
  expect(m.revalidatePath).toHaveBeenCalledWith('/register')
})
