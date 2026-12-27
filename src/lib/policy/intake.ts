import { z } from 'zod'
import { calendarBirthdate, fieldErrors, normalizePhone } from '@/lib/validation'
import {
  COLLECTION_CLOSED, CONTACT_FIELDS, INTAKE_FIELDS, POLICY_CHANGED,
  permitsCollection, smsConsentForNumber, type FieldMode, type IntakeField, type Policy,
} from './model'

const text = (length: number) => z.string().trim().min(1, 'Enter an answer.').max(length)
const yesNo = z.enum(['yes', 'no'], { error: 'Choose Yes or No.' }).transform((v) => v === 'yes')
const base = {
  firstName: text(80), lastName: text(80), email: z.string().trim().toLowerCase().pipe(z.email().max(160)),
}
const fields = {
  birthdate: calendarBirthdate,
  street: text(160), apartment: text(40), city: text(80),
  state: z.string().trim().regex(/^[A-Za-z]{2}$/, 'Use the two-letter state or territory code.').toUpperCase(),
  postalCode: z.string().trim().regex(/^\d{5}(?:-\d{4})?$/, 'Enter a US ZIP code.'),
  cellPhone: z.string().trim().regex(/^\+?[0-9(). -]{7,24}$/, 'Enter a US cell phone number.')
    .transform(normalizePhone).pipe(z.string().regex(/^(?:1)?[0-9]{10}$/, 'Enter a 10-digit US cell phone number.'))
    .transform((digits) => digits.slice(-10)),
  precinct: text(32).transform((v) => v.replace(/^(?:precinct\s+|prec\.?\s+|#\s*)/i, '').trim().toUpperCase())
    .pipe(z.string().regex(/^[A-Z0-9][A-Z0-9 ._-]{0,9}$/, 'Enter a precinct code of up to 10 characters.')),
  servedBefore: yesNo, priorExperience: text(500), cityManager: yesNo, multiPollingPlaceManager: yesNo,
} satisfies Record<IntakeField, z.ZodType>

type Values = Record<string, string>
type Invalid = { ok: false; errors: Values; values: Values }
type Valid<T> = { ok: true; data: T; values: Values }
type Base = z.output<z.ZodObject<typeof base>>
type RecruitingField = 'cityManager' | 'multiPollingPlaceManager'
type FieldData<F extends IntakeField> = { [K in F]?: z.output<(typeof fields)[K]> | (K extends RecruitingField ? never : null) }
export type ContactData = Base & FieldData<(typeof CONTACT_FIELDS)[number]>
export type RegistrationData = Base & FieldData<IntakeField> & {
  confirmedEligibility: true
  answers: Record<string, string>
  consentText: string
  consentAt: Date
  smsConsentText: string | null
  smsConsentAt: Date | null
}

function prepare(policy: Policy | null, input: unknown) {
  if (!policy || !permitsCollection(policy)) return { error: COLLECTION_CLOSED } as const
  // Pick only own properties, including when consumed outside server actions.
  const raw = input && typeof input === 'object' ? input as Record<string, unknown> : {}
  if (!Object.hasOwn(raw, 'policyRevision') || raw.policyRevision !== policy.revision) {
    return { error: POLICY_CHANGED } as const
  }
  const values: Values = {}
  const errors: Values = {}
  function read<T>(key: string, schema: z.ZodType<T>, mode: FieldMode = 'required', missing?: null): T | null | undefined {
    if (mode === 'hidden') return undefined
    const value = Object.hasOwn(raw, key) ? raw[key] : undefined
    if (typeof value === 'string') values[key] = value.slice(0, 2000)
    if (value === undefined || (typeof value === 'string' && !value.trim())) {
      if (mode === 'required') errors[key] = 'This answer is required.'
      return value === undefined ? missing : null
    }
    const result = schema.safeParse(value)
    if (result.success) return result.data
    errors[key] = Object.values(fieldErrors(result.error))[0] ?? 'Check this answer.'
    return undefined
  }
  function collect<F extends IntakeField>(keys: readonly F[], editing: boolean) {
    const identity = {
      firstName: read('firstName', base.firstName), lastName: read('lastName', base.lastName), email: read('email', base.email),
    } as Base // A failed required read always populates errors; never return data when it does.
    const details: Record<string, unknown> = {}
    for (const key of keys) {
      const value = read<string | boolean>(key, fields[key], policy!.fields[key], editing ? undefined : null)
      if (value !== undefined) details[key] = value ?? (key === 'cityManager' || key === 'multiPollingPlaceManager' ? false : null)
    }
    return { ...identity, ...details as FieldData<F> }
  }
  return { policy, values, errors, read, collect }
}

/** Shared boundary for web, paper, and imports with actual recorded consent. */
export function validateRegistration(
  policy: Policy | null,
  input: unknown,
  options: { source?: 'web' | 'paper' | 'import'; at?: Date } = {},
): Valid<RegistrationData> | Invalid {
  const prepared = prepare(policy, input)
  if ('error' in prepared) return { ok: false, errors: { _form: prepared.error! }, values: {} }
  const { policy: config, errors, values, read, collect } = prepared
  const details = collect(INTAKE_FIELDS, false)
  read('consent', z.literal('on'))
  read('confirmedEligibility', z.literal('on'))
  const attested = [config.eligibilityText]
  const answers: Record<string, string> = {}
  for (const question of config.questions) {
    const key = `question.${question.id}`
    const schema = question.kind === 'attest' ? z.literal('on').transform(() => 'yes')
      : question.kind === 'yes_no' ? z.enum(['yes', 'no']) : text(500)
    const answer = read(key, schema, question.mode)
    if (answer) {
      answers[question.id] = answer
      if (question.kind === 'attest') attested.push(question.label)
    }
  }
  // Paper and bulk entry never acquire permission to text. Number-only values
  // are contact data; only a direct opt-in with this notice is SMS evidence.
  const sms = (!options.source || options.source === 'web') && !!config.smsConsent && config.fields.cellPhone !== 'hidden'
    && read('smsConsent', z.literal('on'), 'optional') === 'on'
  if (sms && !details.cellPhone) errors.smsConsent = 'Enter the cell phone number you want to opt in.'
  if (Object.keys(errors).length) return { ok: false, errors, values }
  const at = options.at ?? new Date()
  return {
    ok: true, values,
    data: {
      ...details, answers, confirmedEligibility: true,
      consentText: [config.registrationConsent, ...attested].join('\n\n'), consentAt: at,
      smsConsentAt: sms ? at : null,
      smsConsentText: sms && details.cellPhone ? smsConsentForNumber(config.smsConsent, details.cellPhone) : null,
    },
  }
}

export function validateContactEdit(policy: Policy | null, input: unknown): Valid<ContactData> | Invalid {
  const prepared = prepare(policy, input)
  if ('error' in prepared) return { ok: false, errors: { _form: prepared.error! }, values: {} }
  const { errors, values, collect } = prepared
  const data = collect(CONTACT_FIELDS, true)
  return Object.keys(errors).length ? { ok: false, errors, values } : { ok: true, data, values }
}
