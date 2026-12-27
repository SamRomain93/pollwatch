import { beforeEach, expect, it, vi } from 'vitest'
import { createDraft } from './model'

const m = vi.hoisted(() => ({ transaction: vi.fn(), insert: vi.fn(), values: vi.fn(), set: vi.fn(), select: vi.fn() }))
vi.mock('@/lib/db', () => ({ db: { transaction: m.transaction } }))
import { createVolunteer, updateVolunteerContact } from '@/lib/admin/volunteers'

const revision = 'aad22e4f-377c-4d01-8fac-3fd98530ceda'
const raw = { policyRevision: revision, firstName: 'Ada', lastName: 'Test', email: 'ada@example.test', consent: 'on', confirmedEligibility: 'on', birthdate: 'invalid-hidden', cellPhone: '2025550191', smsConsent: 'on' }
const policy = {
  ...createDraft(), revision, reviewed: true, registrationOpen: true, jurisdiction: 'Exampleton',
  privacyNotice: 'Privacy notice', terms: 'Terms', contactEmail: 'admin@example.test',
  registrationConsent: 'Current consent', eligibilityText: 'Current eligibility',
  fields: { ...createDraft().fields, cellPhone: 'optional' }, smsConsent: 'Optional reminders',
}
const county = { kind: 'county' } as const
const tx = { execute: vi.fn(), select: m.select, insert: m.insert, update: () => ({ set: m.set }) }

beforeEach(() => {
  vi.resetAllMocks()
  m.transaction.mockImplementation((work) => work(tx))
  m.select.mockReturnValue({ from: () => ({ where: () => ({ for: async () => [{ value: JSON.stringify(policy) }] }) }) })
  m.insert.mockReturnValue({ values: m.values })
  m.values.mockReturnValue({ onConflictDoNothing: () => ({ returning: async () => [{ id: 'example' }] }) })
})

it('records current paper evidence and never accepts hidden data or SMS permission', async () => {
  expect(await createVolunteer(county, raw)).toMatchObject({ ok: true })
  expect(m.values).toHaveBeenCalledWith(expect.objectContaining({ emailConfirmedAt: null, consentText: 'Current consent\n\nCurrent eligibility', smsConsentAt: null }))
  expect(m.values.mock.calls[0]?.[0]).not.toHaveProperty('birthdate')
})

it('refuses stale or missing paper and edit revisions without writing', async () => {
  const stale = { ...raw, policyRevision: '' }
  expect(await createVolunteer(county, stale)).toMatchObject({ ok: false })
  expect(await updateVolunteerContact(county, 'example', stale)).toMatchObject({ ok: false })
  expect(m.insert).not.toHaveBeenCalled()
  expect(m.set).not.toHaveBeenCalled()
})

it('refuses any regional paper submission before querying the roster', async () => {
  const scope = { kind: 'regions', cities: ['Exampleton'], precincts: [], locationIds: [] } as const
  for (const input of [raw, { ...raw, city: 'Exampleton' }]) {
    expect(await createVolunteer(scope, input)).toEqual({ ok: false, reason: 'denied' })
  }
  expect(m.transaction).not.toHaveBeenCalled()
  expect(m.insert).not.toHaveBeenCalled()
})

it('clears the stored SMS grant when an authorized edit changes its normalized number', async () => {
  const current = { id: 'example', firstName: 'Ada', lastName: 'Test', email: 'ada@example.test', cellPhone: '2025550190', city: null, precinct: null }
  m.select.mockReturnValueOnce({ from: () => ({ where: () => ({ for: async () => [{ value: JSON.stringify(policy) }] }) }) })
    .mockReturnValueOnce({ from: () => ({ where: () => ({ for: async () => [current] }) }) })
  m.set.mockReturnValue({ where: () => ({ returning: async () => [{ id: 'example' }] }) })
  expect(await updateVolunteerContact(county, 'example', raw)).toMatchObject({ ok: true })
  expect(tx.execute).toHaveBeenCalledOnce()
  expect(m.set).toHaveBeenCalledWith(expect.objectContaining({ cellPhone: '2025550191', smsConsentAt: null, smsConsentText: null }))
})
