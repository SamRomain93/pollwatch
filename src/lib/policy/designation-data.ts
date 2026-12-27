import 'server-only'

import { and, asc, eq, ne } from 'drizzle-orm'
import type { AdminContext } from '@/lib/auth/dal'
import { db } from '@/lib/db'
import { elections, locations, shiftAssignments, shifts, volunteerCycles, volunteers } from '@/lib/db/schema'
import { placementCondition, placementCycle } from '@/lib/shifts/eligibility-query'
import type { DesignationField, DesignationRow } from './designation'

const source = {
  firstName: volunteers.firstName, lastName: volunteers.lastName, birthdate: volunteers.birthdate,
  street: volunteers.street, apartment: volunteers.apartment, city: volunteers.city,
  state: volunteers.state, postalCode: volunteers.postalCode, precinct: volunteers.precinct,
  election: elections.name, shiftDate: shifts.shiftDate, startsAt: shifts.startsAt, endsAt: shifts.endsAt,
  slot: shiftAssignments.slot, location: locations.name, locationCity: locations.city, kind: locations.kind,
} satisfies Record<DesignationField, unknown>

export function canExportDesignation(ctx: AdminContext | null): boolean {
  return !!ctx && (ctx.role === 'owner' || ctx.role === 'super') && ctx.scope.kind === 'county' && ctx.can('users.manage') && ctx.can('volunteers.read')
}

/** Caller must enforce canExportDesignation before calling either county query. */
export async function designationElections() {
  return db.select({ id: elections.id, name: elections.name, date: elections.electionDate }).from(elections)
    .where(eq(elections.isActive, true)).orderBy(asc(elections.electionDate), asc(elections.name))
}

export async function designationRows(electionId: string, includeBackups: boolean, fields: DesignationField[]): Promise<DesignationRow[] | null> {
  const [election] = await db.select({ id: elections.id }).from(elections)
    .where(and(eq(elections.id, electionId), eq(elections.isActive, true))).limit(1)
  if (!election) return null
  const picked = Object.fromEntries(fields.map((field) => [field, source[field]]))
  return db.select(picked).from(shiftAssignments)
    .innerJoin(shifts, eq(shifts.id, shiftAssignments.shiftId))
    .innerJoin(elections, eq(elections.id, shifts.electionId))
    .innerJoin(locations, eq(locations.id, shifts.locationId))
    .innerJoin(volunteers, eq(volunteers.id, shiftAssignments.volunteerId))
    .leftJoin(volunteerCycles, placementCycle(shifts.electionId))
    .where(and(eq(elections.id, electionId), eq(elections.isActive, true), placementCondition,
      ne(shiftAssignments.attendance, 'no_show'), includeBackups ? undefined : eq(shiftAssignments.slot, 'primary')))
    .orderBy(asc(shifts.startsAt), asc(locations.name), asc(shiftAssignments.slot), asc(volunteers.lastName), asc(volunteers.firstName), asc(shiftAssignments.id))
}
