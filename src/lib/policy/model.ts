import { z } from 'zod'

export const FIELD_LABELS = {
  birthdate: 'Date of birth', street: 'Street address', apartment: 'Apartment or unit',
  city: 'City', state: 'State', postalCode: 'ZIP code', cellPhone: 'Cell phone', precinct: 'Precinct',
  servedBefore: 'Have you poll watched before?', priorExperience: 'Prior experience',
  cityManager: 'Interested in recruiting as a city manager?',
  multiPollingPlaceManager: 'Interested in recruiting across polling places?',
} as const
export type IntakeField = keyof typeof FIELD_LABELS
export const INTAKE_FIELDS = Object.keys(FIELD_LABELS) as IntakeField[]
export const CONTACT_FIELDS = ['street', 'apartment', 'city', 'state', 'postalCode', 'cellPhone', 'precinct', 'cityManager', 'multiPollingPlaceManager'] as const
export const MODES = ['hidden', 'optional', 'required'] as const
const mode = z.enum(MODES)
export type FieldMode = z.infer<typeof mode>
const fields = z.strictObject(Object.fromEntries(INTAKE_FIELDS.map((key) => [key, mode])) as Record<IntakeField, typeof mode>)
export const PRESETS = { minimal: 'Minimal / custom', state: 'Statewide starter', local: 'Local jurisdiction starter' } as const
export const QUESTION_KINDS = { attest: 'Affirmation', yes_no: 'Yes or no', text: 'Short text' } as const
export const MAX_QUESTIONS = 12

const short = z.string().trim().max(300)
const prose = z.string().trim().max(12_000)
const questionSchema = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/, 'Use a lowercase key such as local-residency.'),
  label: short.min(1),
  mode,
  kind: z.enum(['attest', 'yes_no', 'text']),
}).refine(({ id }) => !Object.hasOwn(Object.prototype, id), { path: ['id'], message: 'Choose a different question key.' })

export const policyDraftSchema = z.strictObject({
  preset: z.enum(['minimal', 'state', 'local']),
  jurisdiction: z.string().trim().max(160),
  contactEmail: z.union([z.email(), z.literal('')]).pipe(z.string().max(254)),
  reviewed: z.boolean(),
  registrationOpen: z.boolean(),
  interestOpen: z.boolean(),
  fields,
  questions: z.array(questionSchema).max(MAX_QUESTIONS).refine(
    (questions) => new Set(questions.map((q) => q.id)).size === questions.length, 'Question keys must be unique.',
  ),
  eligibilityText: short,
  registrationConsent: z.string().trim().max(2000),
  smsConsent: z.string().trim().max(2000),
  privacyNotice: prose,
  terms: prose,
})
export const policySchema = policyDraftSchema.extend({ revision: z.uuid() })
export type Policy = z.infer<typeof policySchema>
export type PolicyDraft = z.infer<typeof policyDraftSchema>
export type IntakeQuestion = Policy['questions'][number]

function noticesComplete(config: PolicyDraft | null): boolean {
  return !!config && config.reviewed && Boolean(config.jurisdiction && config.contactEmail && config.privacyNotice && config.terms)
}
export function permitsCollection(config: PolicyDraft | null): boolean {
  return !!config && config.registrationOpen && noticesComplete(config) && Boolean(config.eligibilityText && config.registrationConsent)
}
export function permitsMinimalInterest(config: PolicyDraft | null): boolean {
  return !!config && config.interestOpen && noticesComplete(config)
}

export function createDraft(preset: PolicyDraft['preset'] = 'minimal'): PolicyDraft {
  // Workflow starters only, not rules for any named jurisdiction. A preset
  // never turns either form on or supplies legal claims.
  const fieldModes = Object.fromEntries(INTAKE_FIELDS.map((key) => [key, 'hidden'])) as PolicyDraft['fields']
  if (preset === 'state') Object.assign(fieldModes, { state: 'optional', city: 'optional' })
  if (preset === 'local') Object.assign(fieldModes, { city: 'optional', precinct: 'optional' })
  return {
    preset, fields: fieldModes, reviewed: false, registrationOpen: false, interestOpen: false,
    jurisdiction: '', contactEmail: '', questions: [], eligibilityText: '', registrationConsent: '',
    smsConsent: '', privacyNotice: '', terms: '',
  }
}

export function intakeFormConfig(policy: Policy) {
  const { revision, fields, questions, eligibilityText, registrationConsent, smsConsent, contactEmail } = policy
  return { revision, fields, questions: questions.filter((q) => q.mode !== 'hidden'), eligibilityText, registrationConsent, smsConsent, contactEmail }
}
export type IntakeFormConfig = ReturnType<typeof intakeFormConfig>

export const COLLECTION_CLOSED = 'Volunteer intake is not open. Check the interest list for future opportunities.'
export const INTEREST_CLOSED = 'The interest list is not accepting submissions right now.'
export const POLICY_CHANGED = 'The intake policy changed. Reload this page, review the current notices and submit again.'

export function smsConsentForNumber(copy: string, number: string): string {
  return `${copy} (Consented phone number: +1${number})`
}
