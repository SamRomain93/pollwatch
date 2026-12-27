import 'server-only'

import { and, asc, eq, gt, lt, ne, notExists, or, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import type { AdminScope } from '@/lib/auth/dal'
import { db } from '@/lib/db'
import { elections, locations, shiftAssignments, shifts, volunteerCycles, volunteers } from '@/lib/db/schema'
import { locationScopeCondition, volunteerScopeCondition } from '@/lib/queries/scope'
import { placementCondition, placementCycle } from '@/lib/shifts/eligibility-query'
import { claimSeat, releaseSeat } from '@/lib/shifts/fill'
import { notifyReplacements, type Promotion } from '@/lib/shifts/notifications'
import type { Refusal } from '@/lib/shifts/store'
import { newSignupsClosed } from '@/lib/signups'

/** The board's picker is for one shift, not a generic contact roster. */
export async function searchVolunteersForShift(scope: AdminScope, shiftId: string, query: string) {
  const term = query.trim().toLowerCase()
  if (term.length < 2) return []
  const like = `%${term}%`
  const digits = term.replace(/\D/g, '')
  const booked = alias(shifts, 'booked_shift')
  const conflicts = db.select({ one: sql`1` }).from(shiftAssignments)
    .innerJoin(booked, eq(booked.id, shiftAssignments.shiftId))
    .where(and(eq(shiftAssignments.volunteerId, volunteers.id), or(eq(booked.id, shifts.id), and(
      ne(shiftAssignments.attendance, 'no_show'), lt(booked.startsAt, shifts.endsAt), gt(booked.endsAt, shifts.startsAt),
    ))))
  const rows = await db.select({ id: volunteers.id, first: volunteers.firstName, last: volunteers.lastName,
    city: volunteers.city, precinct: volunteers.precinct }).from(volunteers)
    .innerJoin(shifts, eq(shifts.id, shiftId))
    .innerJoin(locations, eq(locations.id, shifts.locationId))
    .innerJoin(elections, eq(elections.id, shifts.electionId))
    .leftJoin(volunteerCycles, placementCycle(shifts.electionId))
    .where(and(locationScopeCondition(scope), volunteerScopeCondition(scope), placementCondition, notExists(conflicts),
      eq(elections.isActive, true), eq(elections.shiftSignupsOpen, true), sql`${shifts.startsAt} > now()`,
      or(sql`lower(${volunteers.firstName} || ' ' || ${volunteers.lastName}) like ${like}`,
        sql`lower(${volunteers.city}) like ${like}`, sql`lower(${volunteers.precinct}) like ${like}`,
        digits.length >= 3 ? sql`${volunteers.cellPhone} like ${'%' + digits + '%'}` : undefined),
    ))
    .orderBy(asc(volunteers.lastName), asc(volunteers.firstName), asc(volunteers.id)).limit(10)
  return rows.map(({ first, last, ...row }) => ({ ...row, name: `${first} ${last}` }))
}

export type AssignOutcome =
  | { ok: true; assignmentId: string; volunteerName: string; locationName: string; startsAt: Date }
  | Refusal

export async function assignVolunteer(
  scope: AdminScope,
  input: { shiftId: string; volunteerId: string; slot: 'primary' | 'backup'; revision: string; command?: boolean },
): Promise<AssignOutcome> {
  const result = await claimSeat(input.shiftId, input.slot, {
    scope, volunteerId: input.volunteerId, revision: input.revision, command: input.command,
    // The optional earlier-registration exception is for self-service only.
    signupCutoff: (kind, date, now) => newSignupsClosed(kind, date, now),
  })
  if (!result.ok) return result
  return {
    ok: true,
    assignmentId: result.assignmentId,
    volunteerName: `${result.person.firstName} ${result.person.lastName}`,
    locationName: result.target.locationName,
    startsAt: result.target.startsAt,
  }
}

export type ReleaseOutcome =
  | {
      ok: true
      volunteerName: string
      volunteerEmail: string
      locationName: string
      startsAt: Date
      endsAt: Date
      slot: 'primary' | 'backup'
      promoted: Promotion | null
    }
  | { ok: false; reason: 'denied' }

export async function releaseAssignment(
  scope: AdminScope,
  assignmentId: string,
): Promise<ReleaseOutcome> {
  const result = await releaseSeat({ scope }, assignmentId)
  if (!result) return { ok: false, reason: 'denied' }

  const promoted = result.changes.find((change) => change.kind === 'promotion') ?? null
  await notifyReplacements(result.changes)
  return {
    ok: true,
    promoted,
    volunteerName: `${result.person.firstName} ${result.person.lastName}`,
    volunteerEmail: result.person.email,
    locationName: result.target.locationName,
    startsAt: result.target.startsAt,
    endsAt: result.target.endsAt,
    slot: result.slot,
  }
}
