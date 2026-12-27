import 'server-only'

import { and, asc, eq, or, sql } from 'drizzle-orm'
import type { AdminScope } from '@/lib/auth/dal'
import { db } from '@/lib/db'
import { users, volunteers } from '@/lib/db/schema'
import {
  validateContactEdit,
  validateRegistration,
  withPolicyRevision,
  type ContactData,
} from '@/lib/policy'
import { POLICY_CHANGED } from '@/lib/policy/model'
import { cityInScope, precinctInScope, volunteerScopeCondition } from '@/lib/queries/scope'

export type ContactPatch = ContactData

type Invalid = { ok: false; reason: 'invalid'; field?: string; message: string }
type StoreFailure = { ok: false; reason: 'storage'; message: string }
const invalid = (errors: Record<string, string>): Invalid => {
  const [field, message] = Object.entries(errors)[0] ?? ['_form', POLICY_CHANGED]
  return { ok: false, reason: 'invalid', field: field === '_form' ? undefined : field, message }
}
const storage = (): StoreFailure => ({
  ok: false,
  reason: 'storage',
  message: 'Could not save the volunteer. Try again.',
})
const revisionOf = (input: unknown): string => {
  if (!input || typeof input !== 'object' || !Object.hasOwn(input, 'policyRevision')) return ''
  const value = (input as { policyRevision?: unknown }).policyRevision
  return typeof value === 'string' ? value : ''
}

export type UpdateOutcome =
  | { ok: true; name: string; fields: string[] }
  | Invalid
  | StoreFailure
  | {
      ok: false
      reason:
        'denied' | 'out-of-scope-city' | 'out-of-scope-precinct' | 'email-locked' | 'email-taken'
    }

export async function updateVolunteerContact(
  scope: AdminScope,
  volunteerId: string,
  input: unknown,
): Promise<UpdateOutcome> {
  const revision = revisionOf(input)
  if (!revision) return invalid({ _form: POLICY_CHANGED })
  try {
    const result = await withPolicyRevision<UpdateOutcome>(revision, async (policy, tx) => {
      const validated = validateContactEdit(policy, input)
      if (!validated.ok) return invalid(validated.errors)
      const patch = validated.data
      const inScope = and(eq(volunteers.id, volunteerId), volunteerScopeCondition(scope))
      const [current] = await tx
        .select({
          id: volunteers.id,
          firstName: volunteers.firstName,
          lastName: volunteers.lastName,
          street: volunteers.street,
          apartment: volunteers.apartment,
          city: volunteers.city,
          state: volunteers.state,
          postalCode: volunteers.postalCode,
          cellPhone: volunteers.cellPhone,
          email: volunteers.email,
          precinct: volunteers.precinct,
          cityManager: volunteers.cityManager,
          multiPollingPlaceManager: volunteers.multiPollingPlaceManager,
        })
        .from(volunteers)
        .where(inScope)
        .for('update')
      if (!current) return { ok: false, reason: 'denied' }

      // Hidden fields are absent from the patch, not cleared. Captains cannot
      // broaden their scope by rewriting a volunteer's home jurisdiction.
      const nextCity = patch.city === undefined ? current.city : patch.city
      const sameCity = (a: string | null, b: string | null) =>
        (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase()
      if (
        !sameCity(nextCity, current.city) &&
        scope.kind !== 'county' &&
        !(
          nextCity &&
          current.city &&
          cityInScope(scope, nextCity) &&
          cityInScope(scope, current.city)
        )
      ) {
        return { ok: false, reason: 'out-of-scope-city' }
      }
      if (
        patch.precinct !== undefined &&
        patch.precinct !== current.precinct &&
        scope.kind !== 'county'
      ) {
        const cityAllows = !!nextCity && cityInScope(scope, nextCity)
        const oldAllows = !!current.precinct && precinctInScope(scope, current.precinct)
        const newAllows = !!patch.precinct && precinctInScope(scope, patch.precinct)
        if (!(cityAllows || (oldAllows && newAllows)))
          return { ok: false, reason: 'out-of-scope-precinct' }
      }

      // A volunteer's identity is also the destination for prior consent, invitations,
      // pending activation, suppressions and account recovery. Never retarget those.
      if (patch.email !== current.email.trim().toLowerCase())
        return { ok: false, reason: 'email-locked' }
      const fields = (Object.keys(patch) as Array<keyof ContactPatch>).filter(
        (key) => patch[key] !== current[key],
      )
      const updated = await tx
        .update(volunteers)
        .set({
          ...patch,
          updatedAt: new Date(),
          // Consent cannot move to a different phone number or survive its removal.
          ...(fields.includes('cellPhone') ? { smsConsentText: null, smsConsentAt: null } : {}),
        })
        .where(inScope)
        .returning({ id: volunteers.id })
      if (!updated.length) return { ok: false, reason: 'denied' }
      // Keep the prior number's STOP and replay protection, not its contact link.
      if (fields.includes('cellPhone') && current.cellPhone && /^\d{10}$/.test(current.cellPhone)) {
        await tx.execute(sql`update notification_callback_events set subject_key=''
          where channel='sms' and subject_key=${'+1' + current.cellPhone}`)
      }
      return { ok: true, name: `${patch.firstName} ${patch.lastName}`, fields }
    })
    return result ?? invalid({ _form: POLICY_CHANGED })
  } catch {
    return storage()
  }
}

export type CreateOutcome =
  | { ok: true; id: string; name: string }
  | Invalid
  | StoreFailure
  | { ok: false; reason: 'denied' | 'email-taken' }

/** Paper entry records the volunteer's own consent, without verifying email or opting into SMS. */
export async function createVolunteer(scope: AdminScope, input: unknown): Promise<CreateOutcome> {
  // Duplicate email feedback requires access to the entire roster.
  if (scope.kind !== 'county') return { ok: false, reason: 'denied' }
  const revision = revisionOf(input)
  if (!revision) return invalid({ _form: POLICY_CHANGED })
  try {
    const result = await withPolicyRevision<CreateOutcome>(revision, async (policy, tx) => {
      const validated = validateRegistration(policy, input, { source: 'paper' })
      if (!validated.ok) return invalid(validated.errors)
      const { data } = validated
      const [row] = await tx
        .insert(volunteers)
        .values({ ...data, emailConfirmedAt: null })
        .onConflictDoNothing({ target: volunteers.email })
        .returning({ id: volunteers.id })
      if (!row) return { ok: false, reason: 'email-taken' }
      return { ok: true, id: row.id, name: `${data.firstName} ${data.lastName}` }
    })
    return result ?? invalid({ _form: POLICY_CHANGED })
  } catch {
    return storage()
  }
}

/** One volunteer, scoped. Used by the edit page — null means "not yours". */
export async function getVolunteerInScope(scope: AdminScope, volunteerId: string) {
  const [row] = await db
    .select({
      id: volunteers.id,
      firstName: volunteers.firstName,
      lastName: volunteers.lastName,
      birthdate: volunteers.birthdate,
      street: volunteers.street,
      apartment: volunteers.apartment,
      city: volunteers.city,
      state: volunteers.state,
      postalCode: volunteers.postalCode,
      cellPhone: volunteers.cellPhone,
      email: volunteers.email,
      precinct: volunteers.precinct,
      cityManager: volunteers.cityManager,
      multiPollingPlaceManager: volunteers.multiPollingPlaceManager,
      username: users.username,
    })
    .from(volunteers)
    .leftJoin(users, eq(users.volunteerId, volunteers.id))
    .where(and(eq(volunteers.id, volunteerId), volunteerScopeCondition(scope)))
    .limit(1)

  return row ?? null
}

/**
 * Scoped lookup for the assign picker.
 *
 * Search rather than shipping the entire roster to each location page.
 *
 * Deliberately not `listVolunteers` — that carries dates of birth and home
 * addresses, and this runs on a public route where only the admin controls are
 * gated. Name, city and precinct are what is needed to pick the right person and
 * nothing more.
 */
export async function searchVolunteerOptions(
  scope: AdminScope,
  query: string,
  limit = 10,
): Promise<Array<{ id: string; name: string; city: string | null; precinct: string | null }>> {
  const needle = query.trim().toLowerCase()
  if (needle.length < 2) return []

  const digits = needle.replace(/\D/g, '')
  const like = `%${needle}%`

  const rows = await db
    .select({
      id: volunteers.id,
      firstName: volunteers.firstName,
      lastName: volunteers.lastName,
      city: volunteers.city,
      precinct: volunteers.precinct,
    })
    .from(volunteers)
    .where(
      and(
        // Scope first and always. The match below only ever narrows it further.
        volunteerScopeCondition(scope),
        or(
          sql`lower(${volunteers.firstName} || ' ' || ${volunteers.lastName}) like ${like}`,
          sql`lower(${volunteers.city}) like ${like}`,
          sql`lower(${volunteers.precinct}) like ${like}`,
          ...(digits.length >= 3 ? [sql`${volunteers.cellPhone} like ${'%' + digits + '%'}`] : []),
        ),
      ),
    )
    .orderBy(asc(volunteers.lastName), asc(volunteers.firstName))
    .limit(limit)

  return rows.map((r) => ({
    id: r.id,
    name: `${r.firstName} ${r.lastName}`,
    city: r.city,
    precinct: r.precinct,
  }))
}
