import 'server-only'

import { and, eq, gt, lt, ne, sql, type SQL } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'

import type { AdminScope } from '@/lib/auth/dal'
import { localInterval, readyAndAvailable } from '@/lib/command/model'
import { db } from '@/lib/db'
import { elections, locations, shiftAssignments, shifts, volunteerCycles, volunteers, type SlotRole } from '@/lib/db/schema'
import { locationScopeCondition, volunteerScopeCondition } from '@/lib/queries/scope'
import { newSignupsClosed, signupClosedMessage } from '@/lib/signups'
import { ELECTION_TZ } from '@/lib/time'
import { eligibleForPlacement } from './eligibility'
import { bookingRevision, bookingSite } from './revision'

export type StaffingTx = Parameters<Parameters<typeof db.transaction>[0]>[0]
export type StaffingActor = { volunteerId: string } | { scope: AdminScope }
export type Refusal = {
  ok: false
  reason: 'denied' | 'taken' | 'closed' | 'started' | 'already-booked' | 'needs-primary' | 'overlap' | 'ineligible' | 'changed'
  message?: string
}

/** Serialize staffing changes across shifts as well as within one shift: one
 * volunteer must not obtain overlapping seats, even through two simultaneous
 * FIFO fills involving different cohorts. This coarse lock is per database;
 * keep the transaction local to SQL (do not send notifications in here). */
export async function withStaffing<T>(work: (tx: StaffingTx) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(1696422301, 19)`)
        return work(tx)
      }, { isolationLevel: 'read committed' })
    } catch (error) {
      const pg = error instanceof Error && error.cause ? error.cause : error
      const code = (pg as { code?: string } | null)?.code
      if (attempt === 2 || (code !== '40P01' && code !== '40001')) throw error
    }
  }
}

export async function lockTarget(tx: StaffingTx, shiftId: string, scope?: AdminScope) {
  // Pin enrollment and the location while reading scope; pin the shift itself
  // against concurrent capacity edits and the migration's assignment trigger.
  const [context] = await tx.select({
    site: bookingSite,
    kind: locations.kind,
    locationSlug: locations.slug,
    electionName: elections.name,
    electionSlug: elections.slug,
    signupsOpen: elections.shiftSignupsOpen,
    active: elections.isActive,
  }).from(shifts)
    .innerJoin(locations, eq(locations.id, shifts.locationId))
    .innerJoin(elections, eq(elections.id, shifts.electionId))
    .where(and(eq(shifts.id, shiftId), scope && locationScopeCondition(scope)))
    .for('share', { of: [elections, locations] })
  if (!context) return null

  const [shift] = await tx.select().from(shifts).where(eq(shifts.id, shiftId)).for('update')
  return shift ? { ...shift, ...context, locationName: context.site.name } : null
}

export type Target = NonNullable<Awaited<ReturnType<typeof lockTarget>>>

export async function lockPerson(tx: StaffingTx, volunteerId: string, scope?: AdminScope) {
  // FOR UPDATE also conflicts with the FK key-share lock needed to create a
  // volunteer_cycles row while the first eligibility decision is in flight.
  const [person] = await tx.select({
    id: volunteers.id,
    firstName: volunteers.firstName,
    lastName: volunteers.lastName,
    email: volunteers.email,
    emailSuppressedAt: volunteers.emailSuppressedAt,
    createdAt: volunteers.createdAt,
    confirmedEligibility: volunteers.confirmedEligibility,
  }).from(volunteers)
    .where(and(eq(volunteers.id, volunteerId), scope && volunteerScopeCondition(scope)))
    .for('update')
  return person ?? null
}

export type Person = NonNullable<Awaited<ReturnType<typeof lockPerson>>>

export async function canPlace(tx: StaffingTx, target: Target, person: Person, command = false) {
  if (!person.confirmedEligibility) return false
  const [cycle] = await tx.select({
    approval: volunteerCycles.approval, credential: volunteerCycles.credential,
    trainedAt: volunteerCycles.trainedAt, availability: volunteerCycles.availability,
  })
    .from(volunteerCycles)
    .where(and(eq(volunteerCycles.electionId, target.electionId), eq(volunteerCycles.volunteerId, person.id)))
    .for('share')
  if (!eligibleForPlacement(person.confirmedEligibility, cycle)) return false
  if (!command) return true
  return !!cycle && readyAndAvailable(
    { ...cycle, trainedAt: cycle.trainedAt?.toISOString() ?? null },
    localInterval(target.startsAt.toISOString(), target.endsAt.toISOString(), ELECTION_TZ), new Date(),
  )
}

export async function bookingRefusal(tx: StaffingTx, target: Pick<Target, 'id'>, volunteerId: string, exceptId?: string): Promise<Refusal | null> {
  const requested = alias(shifts, 'requested_shift')
  const rows = await tx.select({ sameShift: sql<boolean>`${shifts.id} = ${requested.id}` })
    .from(shiftAssignments)
    .innerJoin(shifts, eq(shifts.id, shiftAssignments.shiftId))
    .innerJoin(requested, eq(requested.id, target.id))
    .where(and(
      eq(shiftAssignments.volunteerId, volunteerId),
      exceptId ? ne(shiftAssignments.id, exceptId) : undefined,
      sql`(${eq(shifts.id, requested.id)} OR (
        ${ne(shiftAssignments.attendance, 'no_show')}
        AND ${lt(shifts.startsAt, requested.endsAt)}
        AND ${gt(shifts.endsAt, requested.startsAt)}
      ))`,
    ))
  if (rows.some((row) => row.sameShift)) return { ok: false, reason: 'already-booked' }
  if (rows.length) return { ok: false, reason: 'overlap' }
  return null
}

export type SignupCutoff = typeof newSignupsClosed

export function signupRefusal(target: Target, now: Date, registeredAt: Date, signupCutoff: SignupCutoff = newSignupsClosed): Refusal | null {
  if (!target.signupsOpen || !target.active) {
    return { ok: false, reason: 'closed', message: `Sign-ups are closed for ${target.electionName}.` }
  }
  if (signupCutoff(target.kind, target.shiftDate, now, registeredAt)) {
    return { ok: false, reason: 'closed', message: signupClosedMessage(target.kind) }
  }
  return null
}

export async function seatCounts(tx: StaffingTx, shiftId: string) {
  const [row] = await tx.select({
    primary: sql<number>`count(*) filter (where ${shiftAssignments.slot} = 'primary')::int`,
    backup: sql<number>`count(*) filter (where ${shiftAssignments.slot} = 'backup')::int`,
  }).from(shiftAssignments)
    .where(and(eq(shiftAssignments.shiftId, shiftId), ne(shiftAssignments.attendance, 'no_show')))
  return row
}

/** Repeat both admin scope predicates in the write, including their dynamic
 * roster and precinct arms. Out of scope and nonexistent are indistinguishable. */
export function scopedLocation(shiftId: SQL, scope?: AdminScope) {
  return scope ? sql`exists (
    select 1 from ${shifts} join ${locations} on ${locations.id} = ${shifts.locationId}
    where ${shifts.id} = ${shiftId} and ${locationScopeCondition(scope)}
  )` : sql`true`
}

export async function insertSeat(tx: StaffingTx, shiftId: string, volunteerId: string, slot: SlotRole, scope?: AdminScope) {
  const result = await tx.execute<{ id: string }>(sql`
    insert into ${shiftAssignments} (shift_id, volunteer_id, slot)
    select ${shiftId}::uuid, ${volunteerId}::uuid, ${slot}::slot_role
    where ${scopedLocation(sql`${shiftId}::uuid`, scope)} and ${scope ? sql`exists (
      select 1 from ${volunteers} where ${volunteers.id} = ${volunteerId}::uuid and ${volunteerScopeCondition(scope)}
    )` : sql`true`}
    on conflict (shift_id, volunteer_id) do nothing returning id
  `)
  return result.rows[0]?.id ?? null
}

export async function applicantRefusal(tx: StaffingTx, target: Target, person: Person, signupCutoff: SignupCutoff, revision: string, command = false): Promise<Refusal | null> {
  if (revision !== bookingRevision(target, target.site)) return { ok: false, reason: 'changed' }
  const now = new Date()
  const closed = signupRefusal(target, now, person.createdAt, signupCutoff)
  if (closed) return closed
  if (target.startsAt <= now) return { ok: false, reason: 'started' }
  if (!(await canPlace(tx, target, person, command))) return { ok: false, reason: 'ineligible' }
  return bookingRefusal(tx, target, person.id)
}
