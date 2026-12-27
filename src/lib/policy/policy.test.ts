import { describe, expect, it } from 'vitest'
import { createDraft, policySchema, permitsCollection, permitsMinimalInterest } from './model'
import { validateRegistration, validateContactEdit } from './intake'

const revision = 'daad9e66-5cac-4ad9-a9a6-e53eb48d5776'
const draft = { ...createDraft('local'), revision }
const active = {
  ...draft, reviewed: true, registrationOpen: true, interestOpen: true,
  jurisdiction: 'Exampleton County, New York', contactEmail: 'office@example.test',
  privacyNotice: 'The organizer uses submitted information to coordinate service.',
  terms: 'Submitting does not guarantee an assignment.',
  eligibilityText: 'I meet Exampleton’s confirmed eligibility criteria.',
  registrationConsent: 'I agree to the stated registration data use.',
  fields: { ...draft.fields, cellPhone: 'optional', precinct: 'required' } as const,
  questions: [
    { id: 'review', label: 'I reviewed the local criteria.', mode: 'required', kind: 'attest' },
    { id: 'ignored', label: 'Not collected', mode: 'hidden', kind: 'text' },
  ] as const,
  smsConsent: 'I agree to receive optional shift reminders by text.',
}
const policy = policySchema.parse({ ...active, questions: [...active.questions] })
const identity = {
  policyRevision: revision, firstName: 'Ada', lastName: 'Example', email: ' ADA@EXAMPLE.test ',
  precinct: '007', consent: 'on', confirmedEligibility: 'on', 'question.review': 'on',
}

describe('intake policy', () => {
  it('fails closed without review and completed notices, even with toggles enabled', () => {
    expect(permitsCollection({ ...draft, registrationOpen: true })).toBe(false)
    expect(permitsMinimalInterest({ ...draft, interestOpen: true })).toBe(false)
    expect(permitsCollection(policy)).toBe(true)
    expect(permitsMinimalInterest({ ...policy, registrationOpen: false })).toBe(true)
    expect(permitsMinimalInterest({ ...policy, interestOpen: false })).toBe(false)
  })

  it('rejects unallowlisted fields, reserved question IDs, and duplicate IDs', () => {
    expect(policySchema.safeParse({ ...policy, fields: { ...policy.fields, secret: 'required' } }).success).toBe(false)
    expect(policySchema.safeParse({ ...policy, questions: [{ ...policy.questions[0], id: 'constructor' }] }).success).toBe(false)
    expect(policySchema.safeParse({ ...policy, questions: [policy.questions[0], policy.questions[0]] }).success).toBe(false)
  })

  it('strips unapproved and hidden answers, preserves leading zeros, and saves exact attestation wording', () => {
    const result = validateRegistration(policy, {
      ...identity, birthdate: 'not-visible', ignored: 'not-visible', 'question.ignored': 'not-visible', smsConsentText: 'forged',
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data).not.toHaveProperty('birthdate')
    expect(result.values).not.toHaveProperty('birthdate')
    expect(result.data).toMatchObject({ precinct: '007', email: 'ada@example.test', answers: { review: 'yes' }, consentAt: expect.any(Date), smsConsentAt: null })
    expect(result.data.consentText).toContain(policy.eligibilityText)
    expect(result.data.consentText).toContain(policy.questions[0].label)
  })

  it('rejects missing required fields, missing attestations, and stale submissions', () => {
    expect(validateRegistration(policy, { ...identity, precinct: '' })).toMatchObject({ ok: false, errors: { precinct: expect.any(String) } })
    expect(validateRegistration(policy, { ...identity, 'question.review': '' })).toMatchObject({ ok: false, errors: { 'question.review': expect.any(String) } })
    expect(validateRegistration(policy, { ...identity, policyRevision: 'old' })).toMatchObject({ ok: false, values: {} })
  })

  it('does not condition registration on SMS and binds consent to the normalized number', () => {
    expect(validateRegistration(policy, { ...identity, cellPhone: '202-555-0101' })).toMatchObject({ ok: true, data: { smsConsentAt: null, smsConsentText: null } })
    expect(validateRegistration(policy, { ...identity, smsConsent: 'on' })).toMatchObject({ ok: false, errors: { smsConsent: expect.any(String) } })
    expect(validateRegistration(policy, { ...identity, cellPhone: '+1 (202) 555-0101', smsConsent: 'on' })).toMatchObject({ ok: true, data: { cellPhone: '2025550101', smsConsentAt: expect.any(Date), smsConsentText: expect.stringContaining('+12025550101') } })
    expect(validateRegistration(policy, { ...identity, cellPhone: '202-555-0101', smsConsent: 'on' }, { source: 'paper' })).toMatchObject({ ok: true, data: { smsConsentAt: null, smsConsentText: null } })
  })

  it('limits contact edits to contact fields under the active revision without minting consent', () => {
    expect(validateContactEdit(policy, { ...identity, cellPhone: '', street: 'forged' })).toMatchObject({ ok: true, data: { cellPhone: null } })
    const edit = validateContactEdit(policy, { ...identity, cellPhone: '', street: 'forged' })
    if (edit.ok) {
      expect(edit.data).not.toHaveProperty('street')
      expect(edit.data).not.toHaveProperty('consentText')
      expect(edit.data).not.toHaveProperty('answers')
    }
    expect(validateContactEdit({ ...policy, registrationOpen: false }, identity).ok).toBe(false)
  })
})
