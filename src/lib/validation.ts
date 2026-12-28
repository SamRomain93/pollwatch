import { z } from 'zod'

import { newPassword as password } from './auth/password-rules'
import { normalizeBirthdateSeparators, splitBirthdateDigits } from './birthdate'
import { easternWallClock } from './time'

/** Digits only, so `(202) 555-0101` and `202-555-0101` both store identically. */
export function normalizePhone(input: string): string {
  return input.replace(/\D/g, '')
}

/** (202) 555-0101 */
export function formatPhone(digits: string): string {
  const d = digits.replace(/\D/g, '')
  if (d.length === 10) return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`
  if (d.length === 11 && d.startsWith('1')) {
    return `(${d.slice(1, 4)}) ${d.slice(4, 7)}-${d.slice(7)}`
  }
  return digits
}

const phone = z
  .string()
  .trim()
  .min(1, 'Cell phone number is required.')
  .transform(normalizePhone)
  .refine((d) => d.length === 10 || (d.length === 11 && d.startsWith('1')), {
    message: 'Enter a 10-digit US cell phone number.',
  })
  .transform((d) => (d.length === 11 ? d.slice(1) : d))

/** A ticked box arrives as "on"; an unticked box is absent. Optional — not a gate. */
const optionalTick = z.preprocess((v) => v === 'on', z.boolean())

function normaliseDate(input: string, currentYear: number) {
  const value = normalizeBirthdateSeparators(input)
  if (value === '') return null

  const parts = /^\d+$/.test(value)
    ? splitBirthdateDigits(value)
    : value.split('/')
  if (!parts || parts.length !== 3 || parts.some((p) => !/^\d+$/.test(p))) return null

  // A four-digit leading number is a year: the ISO order a date picker gives.
  const [a, b, c] = parts
  let month: string, day: string, year: string
  if (a.length === 4) {
    ;[year, month, day] = [a, b, c]
  } else {
    ;[month, day, year] = [a, b, c]
  }

  if (month.length > 2 || day.length > 2 || (year.length !== 2 && year.length !== 4)) return null
  const abbreviated = year.length === 2
  let yyyy = Number(year)
  if (abbreviated) {
    // Start with the most recent matching calendar year. The age check below
    // must also rule out the previous century before storing this shortcut.
    yyyy += currentYear - (currentYear % 100)
    if (yyyy > currentYear) yyyy -= 100
  }
  return { mm: Number(month), dd: Number(day), yyyy, abbreviated }
}

/** Use the installation's civil date, not the host's date or UTC midnight. */
function birthdateSchema(minimumAge: 0 | 18) {
  return z.string().trim().transform((raw, ctx) => {
    const today = easternWallClock(new Date())
    const year = today.getUTCFullYear()
    const value = normaliseDate(raw, year)
    if (!value) {
      ctx.addIssue({
        code: 'custom',
        message: 'Enter the full month, day and year, for example 04/28/1972 or 04281972.',
      })
      return z.NEVER
    }

    // Use UTC only to round-trip the input and reject impossible dates.
    const { mm, dd, yyyy, abbreviated } = value
    const parsed = new Date(Date.UTC(yyyy, mm - 1, dd))
    const valid =
      parsed.getUTCFullYear() === yyyy &&
      parsed.getUTCMonth() === mm - 1 &&
      parsed.getUTCDate() === dd
    if (!valid) {
      ctx.addIssue({ code: 'custom', message: 'That date does not exist.' })
      return z.NEVER
    }

    // A February 29 anniversary falls on March 1 in a non-leap year.
    const month = today.getUTCMonth() + 1
    const pending = month < mm || (month === mm && today.getUTCDate() < dd)
    const age = year - yyyy - (pending ? 1 : 0)
    // An age under 20 could also be 100-119. Ask for four digits rather
    // than selecting a century or making assumptions about eligibility.
    if (abbreviated && age < 20) {
      ctx.addIssue({ code: 'custom', message: 'Enter all four digits of the birth year.' })
      return z.NEVER
    }
    if (age < 0) {
      ctx.addIssue({ code: 'custom', message: 'Enter a date of birth in the past.' })
      return z.NEVER
    }
    if (age >= 120) {
      ctx.addIssue({ code: 'custom', message: 'Check the year. That birthday looks wrong.' })
      return z.NEVER
    }
    if (age < minimumAge) {
      ctx.addIssue({ code: 'custom', message: 'Poll watchers must be at least 18 years old.' })
      return z.NEVER
    }
    return parsed.toISOString().slice(0, 10)
  })
}

// Configurable intake uses the jurisdiction's attestations. Only the legacy
// forms keep their original minimum age.
export const calendarBirthdate = birthdateSchema(0)
const birthdate = birthdateSchema(18)

/**
 * Precinct, as people write it.
 *
 * "Precinct 101" was refused with Zod's own "Too big: expected string to have
 * <=10 characters", which tells a volunteer nothing about what to do. The word
 * is redundant next to a field already labelled Precinct, so drop it rather
 * than argue about it.
 */
const precinct = z
  .string()
  .trim()
  .transform((v) => v.replace(/^(?:precincts?|prec\.?|#)\s*/i, '').replace(/\s+/g, '').toUpperCase())

export const registrationSchema = z.object({
  firstName: z.string().trim().min(1, 'First name is required.').max(80),
  lastName: z.string().trim().min(1, 'Last name is required.').max(80),
  birthdate,
  street: z.string().trim().min(1, 'Street address is required.').max(160),
  apartment: z
    .string()
    .trim()
    .max(40)
    .optional()
    .transform((v) => (v ? v : null)),
  city: z.string().trim().min(1, 'City is required.').max(80),
  state: z
    .string()
    .trim()
    .length(2, 'Use the 2-letter state abbreviation.')
    .transform((v) => v.toUpperCase()),
  postalCode: z
    .string()
    .trim()
    .regex(/^\d{5}(-\d{4})?$/, 'Enter a 5-digit ZIP code.'),
  cellPhone: phone,
  email: z
    .email('Enter a valid email address.')
    .trim()
    .toLowerCase()
    .max(160),
  // Precinct is optional. Treat an entry without any digits as unknown.
  precinct: z.preprocess(
    (v) => v ?? '',
    precinct
      .transform((v) => (/\d/.test(v) ? v : null))
      .pipe(
        z
          .string()
          .max(10, 'That precinct number looks too long. Just the number, for example 101.')
          .nullable(),
      ),
  ),

  // A checkbox arrives as "on" when ticked and is absent when not.
  confirmedResidentVoter: z
    .literal('on', {
      error: 'Confirm local voter registration and residency.',
    })
    .transform(() => true),
  confirmedEligibility: z
    .literal('on', {
      error: 'Confirm that you meet the eligibility requirements.',
    })
    .transform(() => true),

  servedBefore: z
    .enum(['yes', 'no'], { error: 'Let us know whether you have poll watched before.' })
    .transform((v) => v === 'yes'),
  priorExperience: z
    .string()
    .trim()
    .max(500)
    .optional()
    .transform((v) => (v ? v : null)),
  cityManager: optionalTick,
  multiPollingPlaceManager: optionalTick,
})

export type RegistrationInput = z.input<typeof registrationSchema>
export type RegistrationData = z.output<typeof registrationSchema>

export const activationSchema = z
  .object({
    token: z.string().min(10),
    username: z
      .string()
      .trim()
      .min(4, 'Username must be at least 4 characters.')
      .max(32, 'Username must be 32 characters or fewer.')
      .regex(
        /^[a-zA-Z0-9._-]+$/,
        'Use letters, numbers, and . _ - only (no spaces).',
      )
      .transform((v) => v.toLowerCase()),
    password,
    confirmPassword: z.string(),
  })
  .refine((v) => v.password === v.confirmPassword, {
    message: 'Passwords do not match.',
    path: ['confirmPassword'],
  })

export const resetRequestSchema = z.object({
  admin: z.literal('on').optional(),
  email: z.email('Enter the email address you registered with.').trim().toLowerCase().max(160),
})

export const resetCompleteSchema = z
  .object({
    token: z.string().min(10),
    password,
    confirmPassword: z.string(),
  })
  .refine((v) => v.password === v.confirmPassword, {
    message: 'Passwords do not match.',
    path: ['confirmPassword'],
  })

export const signInSchema = z.object({
  username: z.string().trim().min(1, 'Enter your username.').toLowerCase(),
  password: z.string().min(1, 'Enter your password.'),
})

/** Flatten a ZodError into `{ field: firstMessage }` for form rendering. */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {}
  for (const issue of error.issues) {
    const key = issue.path.join('.') || '_form'
    if (!out[key]) out[key] = issue.message
  }
  return out
}

/**
 * Contact details an admin may edit on a volunteer's behalf.
 *
 * The registration schema's shape minus the parts that are not contact details:
 * date of birth (identity, not contact), the two eligibility confirmations
 * (statements the volunteer made about themselves, which nobody should be able
 * to make on their behalf), and the prior-experience answer.
 *
 * The two recruiting roles ARE included: unlike eligibility, they are assignments
 * an admin makes (who should recruit where), not attestations the volunteer made
 * about themselves. Without them here, anyone who registered before the roles
 * question existed could never be flagged — re-registration deliberately does
 * not overwrite the row, so admin edit is the only route.
 */
export const contactSchema = z.object({
  firstName: z.string().trim().min(1, 'First name is required.').max(80),
  lastName: z.string().trim().min(1, 'Last name is required.').max(80),
  street: z.string().trim().min(1, 'Street address is required.').max(160),
  apartment: z
    .string()
    .trim()
    .max(40)
    .optional()
    .transform((v) => (v ? v : null)),
  city: z.string().trim().min(1, 'City is required.').max(80),
  state: z
    .string()
    .trim()
    .length(2, 'Use the 2-letter state abbreviation.')
    .transform((v) => v.toUpperCase()),
  postalCode: z
    .string()
    .trim()
    .regex(/^\d{5}(-\d{4})?$/, 'Enter a 5-digit ZIP code.'),
  cellPhone: phone,
  email: z.email('Enter a valid email address.').trim().toLowerCase().max(160),
  precinct: precinct
    .pipe(
      z
        .string()
        .min(1, 'Precinct is required.')
        .max(10, 'That precinct number looks too long — just the number, for example 101.'),
    ),
  cityManager: optionalTick,
  multiPollingPlaceManager: optionalTick,
})

/**
 * A volunteer entered by an admin — the paper-signup path.
 *
 * The two eligibility confirmations are booleans here rather than the form's
 * "on" literal: the admin is recording what the volunteer stated on paper, and
 * the form makes them tick it explicitly.
 */
export const volunteerCreateSchema = contactSchema.extend({
  birthdate,
  confirmedResidentVoter: z
    .literal('on', { error: 'Confirm local voter registration and residency.' })
    .transform(() => true),
  confirmedEligibility: z
    .literal('on', { error: 'Confirm the volunteer meets the eligibility requirements.' })
    .transform(() => true),
  // The select's default option submits an empty string, not nothing at all —
  // and `.optional()` only accepts undefined, so the untouched form was rejected
  // with a type error against a question that is not required. Accept both.
  servedBefore: z
    .union([z.enum(['yes', 'no']), z.literal('')])
    .optional()
    .transform((v) => (v === undefined || v === '' ? null : v === 'yes')),
  priorExperience: z
    .string()
    .trim()
    .max(500)
    .optional()
    .transform((v) => (v ? v : null)),
  cityManager: optionalTick,
  multiPollingPlaceManager: optionalTick,
})
