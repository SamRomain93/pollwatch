import { z } from 'zod'

import { splitBirthdateDigits } from './birthdate'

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

// Accept dates typed on phones, including keypad-only and autofill formats.
/**
 * Digits with no separators, read as a date of birth.
 *
 * Six to eight digits are the phone keypad (no slash key): `12251960` is
 * 12/25/1960 and `42872` is 4/28/72. Eight digits that start with 19 or 20
 * cannot be a month, so `19601225` is 25 December 1960, the same day as
 * `1960-12-25`. A bare year such as `1960` is left alone.
 */
function partsFromDigits(value: string): string[] | null {
  if (/^\d{4}$/.test(value) && /^(?:19|20)\d{2}$/.test(value)) return null

  if (/^\d{8}$/.test(value) && /^(?:19|20)/.test(value)) {
    const month = Number(value.slice(4, 6))
    const day = Number(value.slice(6, 8))
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return [value.slice(0, 4), value.slice(4, 6), value.slice(6, 8)]
    }
  }

  if (!/^\d{4,8}$/.test(value)) return null
  const parts = splitBirthdateDigits(value).filter(Boolean)
  return parts.length === 3 ? parts : null
}

function normaliseDate(input: string): string | null {
  const value = input.trim().replace(/\s+/g, '')
  if (value === '') return null

  const parts = /^\d+$/.test(value)
    ? partsFromDigits(value)
    : value.split(/[/\-.]/).filter(Boolean)
  if (!parts || parts.length !== 3 || parts.some((p) => !/^\d+$/.test(p))) return null

  // A four-digit leading number is a year: the ISO order a date picker gives.
  const [a, b, c] = parts
  let month: string, day: string, year: string
  if (a.length === 4) {
    ;[year, month, day] = [a, b, c]
  } else {
    ;[month, day, year] = [a, b, c]
  }

  if (year.length === 2) {
    // Two digits are ambiguous, so resolve the way a birth year usually goes:
    // anything past this year's last two digits belongs to the last century.
    const currentTwo = new Date().getFullYear() % 100
    year = String(Number(year) > currentTwo ? 1900 + Number(year) : 2000 + Number(year))
  }
  if (year.length !== 4 || month.length > 2 || day.length > 2) return null

  return `${month.padStart(2, '0')}/${day.padStart(2, '0')}/${year}`
}

/**
 * Birthday, stored as an ISO date.
 * Rejects impossible dates like 02/31/1980 by round-tripping through Date.
 */
export const calendarBirthdate = z
  .string()
  .trim()
  .transform((raw, ctx) => {
    const value = normaliseDate(raw)
    if (!value) {
      ctx.addIssue({
        code: 'custom',
        message: 'Enter your date of birth as month, day and year — for example 04/28/1972.',
      })
      return z.NEVER
    }
    return value
  })
  .transform((value, ctx) => {
    const [mm, dd, yyyy] = value.split('/').map(Number)
    const parsed = new Date(Date.UTC(yyyy, mm - 1, dd))
    const valid =
      parsed.getUTCFullYear() === yyyy &&
      parsed.getUTCMonth() === mm - 1 &&
      parsed.getUTCDate() === dd
    if (!valid) {
      ctx.addIssue({ code: 'custom', message: 'That date does not exist.' })
      return z.NEVER
    }

    // Calendar arithmetic, not an averaged year length. Dividing by 365.2425
    // put the boundary up to a day out in either direction, so somebody could be
    // refused on their eighteenth birthday, or accepted the day before it.
    const now = new Date()
    const had = (years: number) => {
      const at = new Date(parsed)
      at.setFullYear(at.getFullYear() + years)
      return at.getTime() <= now.getTime()
    }
    if (parsed.getTime() > now.getTime()) {
      ctx.addIssue({ code: 'custom', message: 'Enter a date of birth in the past.' })
      return z.NEVER
    }
    if (had(120)) {
      ctx.addIssue({ code: 'custom', message: 'Check the year — that birthday looks wrong.' })
      return z.NEVER
    }
    return parsed.toISOString().slice(0, 10)
  })

// Compatibility for legacy callers; configurable intake bases eligibility on
// the jurisdiction’s explicit attestations, not a universal age requirement.
const birthdate = calendarBirthdate.refine((iso) => {
  const adultAt = new Date(`${iso}T00:00:00.000Z`)
  adultAt.setUTCFullYear(adultAt.getUTCFullYear() + 18)
  return adultAt.getTime() <= Date.now()
}, 'Poll watchers must be at least 18 years old.')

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
  // Required, not optional: precinct is what lets captains organise volunteers
  // by where they actually are, and chasing it later is far more work than
  // asking once.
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

/** Shared password rules, so reset and activation cannot drift apart. */
const password = z
  .string()
  .min(10, 'Password must be at least 10 characters.')
  .max(200)
  .regex(/[a-zA-Z]/, 'Password must contain a letter.')
  .regex(/[0-9]/, 'Password must contain a number.')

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
