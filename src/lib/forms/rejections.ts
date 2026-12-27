import 'server-only'

import { desc, gt, sql } from 'drizzle-orm'
import type { z } from 'zod'

import { db } from '@/lib/db'
import { formRejections } from '@/lib/db/schema'
import { redactEmails } from '@/lib/redact'

/**
 * Recording that somebody could not get a form through — and nothing else.
 *
 * Record validation failures even when they occur before the attempt log.
 * The API here takes a ZodError and never a form body, so the values a person
 * typed cannot reach the database even by accident. That matters: a rejected
 * registration holds a real date of birth, home address and phone number, and a
 * diagnostic is not a reason to keep any of it.
 */

/**
 * Field names from a validation failure. Paths only — never `issue.input`.
 *
 * Exported so the test exercises this function rather than a copy of it. A copy
 * would keep passing while this one started leaking.
 */
export function fieldNames(error: z.ZodError): string[] {
  const names = new Set<string>()
  for (const issue of error.issues) {
    const first = issue.path[0]
    names.add(typeof first === 'string' && first.length > 0 ? first : '_form')
  }
  return [...names].sort()
}

/**
 * Public forms are unauthenticated and this runs before rate limiting, so a
 * flood is possible. The cap keeps that bounded: past it, the signal is already
 * unmistakable and more rows add nothing.
 */
const MAX_ROWS_PER_HOUR = 200

export async function recordFormRejection(form: string, error: z.ZodError): Promise<void> {
  try {
    const [recent] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(formRejections)
      .where(gt(formRejections.createdAt, new Date(Date.now() - 60 * 60 * 1000)))

    if ((recent?.n ?? 0) >= MAX_ROWS_PER_HOUR) return

    await db.insert(formRejections).values({ form, fields: fieldNames(error) })
  } catch (cause) {
    // Never let a diagnostic break the thing it is diagnosing.
    console.error('[forms] could not record a rejection', redactEmails(cause))
  }
}

export type RejectionSummary = {
  total: number
  byField: Array<{ field: string; count: number }>
  lastAt: Date | null
}

/**
 * What has been failing lately, worst field first.
 *
 * The number that matters is people who tried and could not finish. One field
 * dominating the list is how a validation rule that is too strict announces
 * itself — before somebody has to write in about it.
 */
export async function recentRejections(withinDays = 7): Promise<RejectionSummary> {
  const since = new Date(Date.now() - withinDays * 24 * 60 * 60 * 1000)

  try {
    const rows = await db
      .select({ fields: formRejections.fields, createdAt: formRejections.createdAt })
      .from(formRejections)
      .where(gt(formRejections.createdAt, since))
      .orderBy(desc(formRejections.createdAt))

    const counts = new Map<string, number>()
    for (const row of rows) {
      for (const field of row.fields) counts.set(field, (counts.get(field) ?? 0) + 1)
    }

    return {
      total: rows.length,
      byField: [...counts.entries()]
        .map(([field, count]) => ({ field, count }))
        .sort((a, b) => b.count - a.count),
      lastAt: rows[0]?.createdAt ?? null,
    }
  } catch (cause) {
    console.error('[forms] could not read rejections', redactEmails(cause))
    return { total: 0, byField: [], lastAt: null }
  }
}

/** How the fields are named to somebody reading the admin page. */
export const FIELD_LABEL: Record<string, string> = {
  firstName: 'First name',
  lastName: 'Last name',
  birthdate: 'Date of birth',
  street: 'Street address',
  apartment: 'Apartment',
  city: 'City',
  state: 'State',
  postalCode: 'ZIP code',
  cellPhone: 'Cell phone',
  email: 'Email',
  precinct: 'Precinct',
  confirmedResidentVoter: 'Voter confirmation',
  confirmedEligibility: 'Eligibility confirmation',
  servedBefore: 'Poll watched before',
  priorExperience: 'Prior experience',
  cityManager: 'City Manager',
  multiPollingPlaceManager: 'Multi-Polling Place Manager',
  _form: 'The form as a whole',
}
