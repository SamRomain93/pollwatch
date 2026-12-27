import { beforeEach, expect, it, vi } from 'vitest'
import { createDraft } from '@/lib/policy/model'

const m = vi.hoisted(() => ({
  getBrand: vi.fn(), getPolicy: vi.fn(), nextElection: vi.fn(), checkRateLimit: vi.fn(), recordAttempt: vi.fn(), noteSuccessfulRegistration: vi.fn(),
  transaction: vi.fn(), update: vi.fn(), insert: vi.fn(), values: vi.fn(), returning: vi.fn(), findVolunteer: vi.fn(), findUser: vi.fn(), deliver: vi.fn(),
}))
vi.mock('@/lib/db', () => ({ db: { transaction: m.transaction } }))
vi.mock('@/lib/brand', () => ({ getBrand: m.getBrand }))
vi.mock('@/lib/queries/elections', () => ({ nextElection: m.nextElection }))
vi.mock('@/lib/auth/rate-limit', () => m)
vi.mock('@/lib/notify/confirmations', () => ({ deliverConfirmation: m.deliver, alertConfirmationFailure: vi.fn() }))
vi.mock('@/lib/notify/email', () => ({ sendEmail: vi.fn() }))
vi.mock('@/lib/policy', async (load) => ({ ...await load<typeof import('@/lib/policy')>(), getPolicy: m.getPolicy }))
import { register } from './actions'

const revision = '141c2426-5796-4cc4-883f-9f4732ca728e'
const policy = {
  ...createDraft(), revision, reviewed: true, registrationOpen: true, jurisdiction: 'Exampleton',
  contactEmail: 'office@example.test', privacyNotice: 'Privacy notice', terms: 'Terms',
  registrationConsent: 'I agree to the current notice.', eligibilityText: 'I meet the current local criteria.',
  questions: [{ id: 'reviewed', label: 'I read the information.', kind: 'attest', mode: 'required' }],
}
const base = { policyRevision: revision, electionId: 'election', consent: 'on', confirmedEligibility: 'on', 'question.reviewed': 'on', email: 'Test@Example.test', firstName: 'Taylor', lastName: 'Example' }
function form(overrides?: Record<string, string>) {
  const data = new FormData()
  for (const [key, value] of Object.entries({ ...base, ...overrides })) data.set(key, value)
  return data
}
const submit = (data: FormData) => register({ status: 'idle' }, data)

beforeEach(() => {
  vi.resetAllMocks()
  m.nextElection.mockResolvedValue({ id: 'election' })
  m.getPolicy.mockResolvedValue(policy)
  m.checkRateLimit.mockResolvedValue({ allowed: true })
  m.transaction.mockImplementation((work) => work({
    select: vi.fn().mockReturnValueOnce({ from: () => ({ where: () => ({ for: async () => [{ value: JSON.stringify(policy) }] }) }) })
      .mockReturnValueOnce({ from: () => ({ where: () => ({ for: async () => [{ id: 'election' }] }) }) }),
    update: m.update, insert: m.insert,
    query: { volunteers: { findFirst: m.findVolunteer }, users: { findFirst: m.findUser } },
  }))
  m.insert.mockReturnValue({ values: m.values })
  m.values.mockReturnValue({ onConflictDoNothing: () => ({ returning: m.returning }) })
  m.returning.mockResolvedValue([{ id: 'new-volunteer' }])
  m.deliver.mockResolvedValue({ ok: true })
})

it('uses the current policy allowlist on a real public action submission', async () => {
  expect(await submit(form({ birthdate: 'hidden', cellPhone: 'hidden', 'question.forged': 'hidden', smsConsent: 'on' }))).toMatchObject({ status: 'sent' })
  expect(m.values).toHaveBeenCalledWith({
    firstName: 'Taylor', lastName: 'Example', email: 'test@example.test', confirmedEligibility: true,
    answers: { reviewed: 'yes' }, consentAt: expect.any(Date), smsConsentAt: null, smsConsentText: null,
    consentText: 'I agree to the current notice.\n\nI meet the current local criteria.\n\nI read the information.',
  })
  expect(m.deliver).toHaveBeenCalledWith(expect.objectContaining({ volunteerId: 'new-volunteer', to: 'test@example.test' }))
})

it('does not update existing details or evidence when the same email resubmits', async () => {
  m.returning.mockResolvedValue([])
  m.findVolunteer.mockResolvedValue({ id: 'existing-volunteer', firstName: 'Original' })
  expect(await submit(form())).toMatchObject({ status: 'sent' })
  expect(m.update).not.toHaveBeenCalled()
  expect(m.deliver).toHaveBeenCalledWith({ volunteerId: 'existing-volunteer', to: 'test@example.test', firstName: 'Original' })
})

it('rejects policy changes that happen after the initial read and before write', async () => {
  m.transaction.mockImplementationOnce((work) => work({
    select: () => ({ from: () => ({ where: () => ({ for: async () => [] }) }) }), insert: m.insert,
  }))
  expect(await submit(form())).toMatchObject({ status: 'error', errors: { _form: expect.stringContaining('changed') } })
  expect(m.insert).not.toHaveBeenCalled()
  expect(m.deliver).not.toHaveBeenCalled()
})

it('enforces the existing registration email/IP rate limit before storage', async () => {
  m.checkRateLimit.mockResolvedValue({ allowed: false, message: 'Please wait.' })
  expect(await submit(form())).toMatchObject({ status: 'error', errors: { _form: 'Please wait.' } })
  expect(m.transaction).not.toHaveBeenCalled()
  expect(m.deliver).not.toHaveBeenCalled()
})

it('shows the installed public contact on a delayed confirmation, not deployment defaults', async () => {
  m.deliver.mockResolvedValue({ ok: false, error: 'unavailable' })
  m.getBrand.mockResolvedValue({ name: 'Sample Observer Committee', email: 'help@example.test' })
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    const result = await submit(form())
    expect(result.status).toBe('sent')
    expect(result.message).toContain('Sample Observer Committee')
    expect(result.message).toContain('help@example.test')
    expect(result.message).not.toMatch(/organizers@example.test|on its way/i)
  } finally { log.mockRestore() }
})

it.each(['unavailable', 'unconfigured'])('uses reviewed contact details if the brand is %s after saving', async (mode) => {
  m.deliver.mockResolvedValue({ ok: false, error: 'unavailable' })
  if (mode === 'unavailable') m.getBrand.mockRejectedValueOnce(new Error('unavailable'))
  else m.getBrand.mockResolvedValue({ name: 'Example Observer Team', email: 'organizers@example.test' })
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    const result = await submit(form())
    expect(result.status).toBe('sent')
    expect(result.message).toContain(policy.contactEmail)
    expect(result.message).not.toContain('organizers@example.test')
  } finally { log.mockRestore() }
})
