import 'server-only'

import { and, eq, exists, inArray, or, sql, type SQL } from 'drizzle-orm'

import type { AdminScope } from '@/lib/auth/dal'
import { db } from '@/lib/db'
import {
  locationPrecincts,
  locations,
  shiftAssignments,
  shifts,
  volunteers,
} from '@/lib/db/schema'

/**
 * Turning a captain's assigned regions into SQL.
 *
 * Two rules hold everything else up:
 *
 * 1. **Every function here returns `SQL`, never `SQL | undefined`.** The old
 *    shape returned `undefined` for unrestricted roles, which meant a caller who
 *    forgot to branch passed `undefined` into `.where()` — and `.where(undefined)`
 *    is not an error, it is a query with no WHERE clause at all. A county-wide
 *    dump was one missing `if` away. County scope now returns `sql\`true\``, so
 *    the worst a forgetful caller gets is a redundant predicate.
 *
 * 2. **Scope is a required parameter everywhere.** Not optional, not defaulted.
 *    Forgetting it is a typecheck failure rather than a leak.
 *
 * Read scope and write scope are the same expression, deliberately. If they
 * could drift, a captain could eventually write to something they cannot read,
 * or read something they cannot see listed.
 */

/** Cities are free text, so compare them the way people type them. */
const norm = (city: string) => city.trim().toLowerCase()

/**
 * Locations a scope covers: in one of its cities, granted explicitly, or hosting
 * one of its precincts.
 */
export function locationScopeCondition(scope: AdminScope): SQL {
  if (scope.kind === 'county') return sql`true`

  const clauses: SQL[] = []
  if (scope.cities.length > 0) {
    clauses.push(
      inArray(
        sql`lower(btrim(${locations.city}))`,
        scope.cities.map(norm),
      ),
    )
  }
  if (scope.locationIds.length > 0) clauses.push(inArray(locations.id, scope.locationIds))
  if (scope.precincts.length > 0) {
    clauses.push(
      exists(
        db
          .select({ one: sql`1` })
          .from(locationPrecincts)
          .where(
            and(
              eq(locationPrecincts.locationId, locations.id),
              inArray(locationPrecincts.precinct, scope.precincts),
            ),
          ),
      ),
    )
  }

  // A captain with no regions assigned sees NOTHING, not everything. This line
  // looks like a redundant guard and is the opposite: deleting it, or "tidying"
  // it to return true, hands a half-configured captain the entire county.
  if (clauses.length === 0) return sql`false`
  return clauses.length === 1 ? clauses[0] : or(...clauses)!
}

/**
 * Volunteers a scope covers: living in one of its cities, registered in one of
 * its precincts, or holding a shift at one of its locations.
 *
 * That third arm is why captains can manage a volunteer who lives one town over
 * but is working a poll in their city — the people they actually deal with on
 * the day.
 */
export function volunteerScopeCondition(scope: AdminScope): SQL {
  if (scope.kind === 'county') return sql`true`

  const clauses: SQL[] = []
  if (scope.cities.length > 0) {
    clauses.push(inArray(sql`lower(btrim(${volunteers.city}))`, scope.cities.map(norm)))
  }
  if (scope.precincts.length > 0) clauses.push(inArray(volunteers.precinct, scope.precincts))
  clauses.push(
    exists(
      db
        .select({ one: sql`1` })
        .from(shiftAssignments)
        .innerJoin(shifts, eq(shifts.id, shiftAssignments.shiftId))
        .innerJoin(locations, eq(locations.id, shifts.locationId))
        .where(and(eq(shiftAssignments.volunteerId, volunteers.id), locationScopeCondition(scope))),
    ),
  )

  return clauses.length === 1 ? clauses[0] : or(...clauses)!
}

/**
 * The gates below are the only functions permitted to consume an id that came
 * from a request. Each resolves the id and the scope in ONE statement, so
 * filtering happens in the WHERE clause and never in JavaScript.
 *
 * `grep -n "InScope" src/app/admin/actions.ts` is the audit of the mutation
 * surface.
 */

export async function locationInScope(scope: AdminScope, locationId: string): Promise<boolean> {
  if (scope.kind === 'county') return true
  const rows = await db
    .select({ one: sql`1` })
    .from(locations)
    .where(and(eq(locations.id, locationId), locationScopeCondition(scope)))
    .limit(1)
  return rows.length > 0
}

export async function shiftInScope(scope: AdminScope, shiftId: string): Promise<boolean> {
  if (scope.kind === 'county') return true
  const rows = await db
    .select({ one: sql`1` })
    .from(shifts)
    .innerJoin(locations, eq(locations.id, shifts.locationId))
    .where(and(eq(shifts.id, shiftId), locationScopeCondition(scope)))
    .limit(1)
  return rows.length > 0
}

export async function assignmentInScope(scope: AdminScope, assignmentId: string): Promise<boolean> {
  if (scope.kind === 'county') return true
  const rows = await db
    .select({ one: sql`1` })
    .from(shiftAssignments)
    .innerJoin(shifts, eq(shifts.id, shiftAssignments.shiftId))
    .innerJoin(locations, eq(locations.id, shifts.locationId))
    .where(and(eq(shiftAssignments.id, assignmentId), locationScopeCondition(scope)))
    .limit(1)
  return rows.length > 0
}

export async function volunteerInScope(scope: AdminScope, volunteerId: string): Promise<boolean> {
  if (scope.kind === 'county') return true
  const rows = await db
    .select({ one: sql`1` })
    .from(volunteers)
    .where(and(eq(volunteers.id, volunteerId), volunteerScopeCondition(scope)))
    .limit(1)
  return rows.length > 0
}

/**
 * Whether a scope may place someone in a given city — used when creating a paper
 * signup, which has no existing row to gate, and when editing a volunteer's city,
 * which must not be able to push them out of view or pull an outsider in.
 */
export function cityInScope(scope: AdminScope, city: string): boolean {
  if (scope.kind === 'county') return true
  return scope.cities.map(norm).includes(norm(city))
}

export function precinctInScope(scope: AdminScope, precinct: string): boolean {
  if (scope.kind === 'county') return true
  return scope.precincts.includes(precinct.trim())
}

/** True when a captain has been given no regions at all — they should see nothing. */
export function scopeIsEmpty(scope: AdminScope): boolean {
  return (
    scope.kind === 'regions' &&
    scope.cities.length === 0 &&
    scope.locationIds.length === 0 &&
    scope.precincts.length === 0
  )
}
