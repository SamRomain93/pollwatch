import 'server-only'

import { and, asc, count, eq, exists, getTableColumns, inArray, ne, or, sql } from 'drizzle-orm'

import { SHIFT_SLOTS, backupAvailable } from '@/lib/config'
import { db } from '@/lib/db'
import {
  elections,
  locationPrecincts,
  locations,
  shiftAssignments,
  shifts,
  volunteers,
  waitlist,
  type LocationKind,
  type SlotRole,
} from '@/lib/db/schema'

export type LocationSummary = {
  id: string
  slug: string
  name: string
  street: string
  city: string
  state: string
  postalCode: string | null
  precincts: string[]
  totalSlots: number
  filledSlots: number
}

/**
 * Locations of one kind taking part in one election, with coverage totals.
 *
 * An inner join on shifts means a location only appears if that election
 * actually has shifts there — so an election can run at a subset of sites
 * without needing a separate list of which.
 */
export async function listLocations(
  kind: LocationKind,
  electionId: string,
): Promise<LocationSummary[]> {
  const rows = await db
    .select({
      id: locations.id,
      slug: locations.slug,
      name: locations.name,
      street: locations.street,
      city: locations.city,
      state: locations.state,
      postalCode: locations.postalCode,
      totalSlots: sql<number>`sum(${shifts.primaryCapacity} + ${shifts.backupCapacity})::int`,
      filledSlots: sql<number>`sum((select count(*) from ${shiftAssignments}
        where ${shiftAssignments.shiftId} = ${shifts.id} and ${shiftAssignments.attendance} <> 'no_show'))::int`,
    })
    .from(locations)
    .innerJoin(
      shifts,
      and(eq(shifts.locationId, locations.id), eq(shifts.electionId, electionId)),
    )
    .where(eq(locations.kind, kind))
    .groupBy(locations.id)
    .orderBy(asc(locations.city), asc(locations.name))

  const precinctRows = await db
    .select({ locationId: locationPrecincts.locationId, precinct: locationPrecincts.precinct })
    .from(locationPrecincts)
    .innerJoin(locations, eq(locations.id, locationPrecincts.locationId))
    .where(eq(locations.kind, kind))
    .orderBy(asc(locationPrecincts.precinct))

  const precinctsByLocation = new Map<string, string[]>()
  for (const row of precinctRows) {
    const list = precinctsByLocation.get(row.locationId) ?? []
    list.push(row.precinct)
    precinctsByLocation.set(row.locationId, list)
  }

  return rows.map((row) => ({
    id: row.id,
    slug: row.slug,
    name: row.name,
    street: row.street,
    city: row.city,
    state: row.state,
    postalCode: row.postalCode,
    precincts: precinctsByLocation.get(row.id) ?? [],
    totalSlots: row.totalSlots,
    filledSlots: row.filledSlots,
  }))
}

export type LocationDetail = {
  id: string
  slug: string
  kind: LocationKind
  name: string
  street: string
  city: string
  state: string
  postalCode: string | null
  precincts: string[]
}

export async function getLocation(
  kind: LocationKind,
  slug: string,
): Promise<LocationDetail | null> {
  const row = await db.query.locations.findFirst({
    where: and(eq(locations.kind, kind), eq(locations.slug, slug)),
  })
  if (!row) return null

  const precincts = await db
    .select({ precinct: locationPrecincts.precinct })
    .from(locationPrecincts)
    .where(eq(locationPrecincts.locationId, row.id))
    .orderBy(asc(locationPrecincts.precinct))

  return {
    id: row.id,
    slug: row.slug,
    kind: row.kind,
    name: row.name,
    street: row.street,
    city: row.city,
    state: row.state,
    postalCode: row.postalCode,
    precincts: precincts.map((p) => p.precinct),
  }
}

export type SlotView = {
  slot: SlotRole
  capacity: number
  filled: number
  /** Only the volunteer's own record, or all active records for scoped staff. */
  assignments: { assignmentId: string; isMe: boolean; name: string }[]
  blockedReason?: string
}

export type ShiftView = {
  id: string
  shiftDate: string
  startsAt: Date
  endsAt: Date
  sortOrder: number
  started: boolean
  slots: SlotView[]
  onWaitlist: boolean
  myNoShow: boolean
}

/**
 * Shifts for a location, with who holds each slot.
 *
 * `revealNames` is off for volunteers on purpose: anyone can register, so a
 * public roster of every poll watcher by name, location, and hour is
 * not something the signup page should hand out. Admins see the names.
 */
export async function getShiftsForLocation(
  locationId: string,
  electionId: string,
  viewerVolunteerId: string | null,
  revealNames = false,
): Promise<ShiftView[]> {
  // Capacity, attendance and queue state must come from the same snapshot,
  // otherwise a resize between the two reads can show impossible coverage.
  return db.transaction(async (tx) => {
    // New claims stop at start time. A volunteer already queued for a shift in
    // progress can still leave its waitlist before a no-show opens a seat.
    const shiftRows = await tx
      .select({ ...getTableColumns(shifts), started: sql<boolean>`${shifts.startsAt} <= now()` })
      .from(shifts)
      .where(
        and(
          eq(shifts.locationId, locationId),
          eq(shifts.electionId, electionId),
          or(sql`${shifts.startsAt} > now()`, viewerVolunteerId ? and(
            sql`${shifts.endsAt} > now()`,
            exists(tx.select({ id: waitlist.id }).from(waitlist).where(and(
              eq(waitlist.shiftId, shifts.id), eq(waitlist.volunteerId, viewerVolunteerId),
            ))),
          ) : undefined),
        ),
      )
      .orderBy(asc(shifts.startsAt))

    if (shiftRows.length === 0) return []

    const ids = shiftRows.map((shift) => shift.id)
    const [assignments, myQueue] = await Promise.all([
      tx.select({
        id: shiftAssignments.id,
        shiftId: shiftAssignments.shiftId,
        slot: shiftAssignments.slot,
        attendance: shiftAssignments.attendance,
        volunteerId: shiftAssignments.volunteerId,
        firstName: volunteers.firstName,
        lastName: volunteers.lastName,
      }).from(shiftAssignments)
        .innerJoin(volunteers, eq(volunteers.id, shiftAssignments.volunteerId))
        .where(and(inArray(shiftAssignments.shiftId, ids), or(
          ne(shiftAssignments.attendance, 'no_show'),
          viewerVolunteerId ? eq(shiftAssignments.volunteerId, viewerVolunteerId) : undefined,
        )))
        .orderBy(asc(shiftAssignments.createdAt), asc(shiftAssignments.id)),
      viewerVolunteerId ? tx.select({ shiftId: waitlist.shiftId }).from(waitlist)
        .where(and(eq(waitlist.volunteerId, viewerVolunteerId), inArray(waitlist.shiftId, ids))) : [],
    ])

    const queued = new Set(myQueue.map((entry) => entry.shiftId))
    const byShift = new Map<string, typeof assignments>()
    for (const assignment of assignments) {
      const list = byShift.get(assignment.shiftId) ?? []
      list.push(assignment)
      byShift.set(assignment.shiftId, list)
    }

    return shiftRows.map((shift) => {
      const rows = byShift.get(shift.id) ?? []
      const active = rows.filter((row) => row.attendance !== 'no_show')
      const primaryTaken = active.some((row) => row.slot === 'primary')
      const slots = SHIFT_SLOTS.flatMap((slot): SlotView[] => {
        const capacity = slot === 'primary' ? shift.primaryCapacity : shift.backupCapacity
        if (capacity === 0) return []
        const held = active.filter((row) => row.slot === slot)
        return [{
          slot,
          capacity,
          filled: held.length,
          assignments: held.filter((row) => revealNames || row.volunteerId === viewerVolunteerId).map((row) => ({
            assignmentId: row.id,
            isMe: row.volunteerId === viewerVolunteerId,
            name: `${row.firstName} ${row.lastName}`,
          })),
          blockedReason: slot === 'backup' && !backupAvailable(primaryTaken)
            ? 'Backup sign-ups open once at least one poll watcher is assigned.' : undefined,
        }]
      })
      return {
        id: shift.id,
        shiftDate: shift.shiftDate,
        startsAt: shift.startsAt,
        endsAt: shift.endsAt,
        sortOrder: shift.sortOrder,
        started: shift.started,
        slots,
        onWaitlist: queued.has(shift.id),
        myNoShow: rows.some((row) => row.attendance === 'no_show' && row.volunteerId === viewerVolunteerId),
      }
    })
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' })
}

export type MyShift = {
  assignmentId: string
  attendance: typeof shiftAssignments.$inferSelect.attendance
  slot: SlotRole
  startsAt: Date
  endsAt: Date
  shiftDate: string
  locationName: string
  locationStreet: string
  locationCity: string
  locationKind: LocationKind
  locationSlug: string
  electionName: string
  electionSlug: string
}

/**
 * A volunteer's shifts, split into upcoming and past.
 *
 * "Past" is decided by Postgres rather than by the process clock, which keeps
 * the boundary consistent across serverless regions and keeps the page
 * component free of a render-time `Date.now()`.
 */
export async function getMyShifts(
  volunteerId: string,
): Promise<{ upcoming: MyShift[]; past: MyShift[] }> {
  const rows = await db
    .select({
      assignmentId: shiftAssignments.id,
      attendance: shiftAssignments.attendance,
      slot: shiftAssignments.slot,
      startsAt: shifts.startsAt,
      endsAt: shifts.endsAt,
      shiftDate: shifts.shiftDate,
      locationName: locations.name,
      locationStreet: locations.street,
      locationCity: locations.city,
      locationKind: locations.kind,
      locationSlug: locations.slug,
      electionName: elections.name,
      electionSlug: elections.slug,
      isPast: sql<boolean>`${shifts.endsAt} < now()`,
    })
    .from(shiftAssignments)
    .innerJoin(shifts, eq(shifts.id, shiftAssignments.shiftId))
    .innerJoin(locations, eq(locations.id, shifts.locationId))
    .innerJoin(elections, eq(elections.id, shifts.electionId))
    .where(eq(shiftAssignments.volunteerId, volunteerId))
    .orderBy(asc(shifts.startsAt))

  const upcoming: MyShift[] = []
  const past: MyShift[] = []
  for (const { isPast, ...shift } of rows) {
    ;(isPast ? past : upcoming).push(shift)
  }
  return { upcoming, past }
}

export async function countMyShifts(volunteerId: string): Promise<number> {
  const [row] = await db
    .select({ value: count() })
    .from(shiftAssignments)
    .where(eq(shiftAssignments.volunteerId, volunteerId))
  return row?.value ?? 0
}

/**
 * Whether this location has any shifts at all for this election, past or not.
 *
 * Needed because the board now hides shifts that have already started: without
 * this, a location whose whole day is behind it would be indistinguishable from
 * one that was never part of the election, and the page would 404 on a URL that
 * was perfectly good this morning.
 */
export async function locationHasShifts(locationId: string, electionId: string): Promise<boolean> {
  const rows = await db
    .select({ one: sql`1` })
    .from(shifts)
    .where(and(eq(shifts.locationId, locationId), eq(shifts.electionId, electionId)))
    .limit(1)
  return rows.length > 0
}