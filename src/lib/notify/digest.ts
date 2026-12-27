import 'server-only'

import { and, asc, desc, eq, gt, inArray, ne, sql } from 'drizzle-orm'

import { db } from '@/lib/db'
import { occupiedByShift, totalOccupied, totalSeats } from '@/lib/queries/seat-totals'
import { ELECTION_TZ, formatElectionTime } from '@/lib/time'
import {
  captainScopes,
  cronRuns,
  elections,
  locationPrecincts,
  locations,
  shiftAssignments,
  shifts,
  users,
  volunteers,
} from '@/lib/db/schema'

/**
 * One email a day, per organiser, covering their own areas.
 *
 * Batch updates rather than interrupting organizers for every event.
 * The window is "since this job last succeeded", not "the last 24 hours". A
 * missed run then catches up rather than silently dropping a day — which is the
 * same mistake the reminder job used to make.
 */

export type DigestRecipient = {
  userId: string
  username: string
  email: string
  role: string
  scopeCities: string[]
  scopePrecincts: string[]
  scopeLocationIds: string[]
  countyWide: boolean
}

/** Everyone who should get a digest, with their reach attached. */
export async function digestRecipients(): Promise<DigestRecipient[]> {
  const rows = await db
    .select({
      userId: users.id,
      username: users.username,
      email: sql<string | null>`coalesce(${volunteers.email}, ${users.email})`,
      role: users.role,
    })
    .from(users)
    .leftJoin(volunteers, eq(volunteers.id, users.volunteerId))
    .where(and(eq(users.isActive, true), ne(users.role, 'volunteer')))
    .orderBy(asc(users.username))

  const scopes = await db
    .select({
      userId: captainScopes.userId,
      city: captainScopes.city,
      precinct: captainScopes.precinct,
      locationId: captainScopes.locationId,
    })
    .from(captainScopes)

  return rows.flatMap((row) => {
    if (!row.email) return []
    const mine = scopes.filter((s) => s.userId === row.userId)
    return [
      {
        userId: row.userId,
        username: row.username,
        email: row.email,
        role: String(row.role),
        countyWide: row.role === 'owner' || row.role === 'super',
        scopeCities: mine.map((s) => s.city).filter((v): v is string => Boolean(v)),
        scopePrecincts: mine.map((s) => s.precinct).filter((v): v is string => Boolean(v)),
        scopeLocationIds: mine.map((s) => s.locationId).filter((v): v is string => Boolean(v)),
      },
    ]
  })
}

export type DigestRegistration = {
  name: string
  city: string
  precinct: string | null
  email: string
  phone: string
  servedBefore: boolean | null
}

export type DigestClaim = {
  volunteerName: string
  locationName: string
  city: string
  date: string
  /** Without this, two shifts on the same day at the same place read as a duplicate. */
  time: string
  slot: string
  /**
   * Still held at send time. Claims are filtered by assignment creation, so a
   * claim-then-release inside the window would otherwise read as news without
   * its cancellation. Verified against the assignment table just before
   * sending, not at query time, so a release minutes before the run still
   * counts.
   */
  released: boolean
}

export type Digest = {
  registrations: DigestRegistration[]
  claims: DigestClaim[]
  openSlots: number
  totalSlots: number
}

/**
 * A recipient's own slice of what happened.
 *
 * The scope predicates are written out here rather than reusing
 * `queries/scope.ts` because this runs from a cron with no session, so there is
 * no AdminScope to pass. They mirror the same three axes: cities, precincts and
 * individual locations. A captain with no areas matches nothing, which is the
 * same fail-closed answer they get everywhere else.
 */
export async function buildDigest(to: DigestRecipient, since: Date): Promise<Digest> {
  // Built arm by arm rather than with placeholder values. A sentinel like [' ']
  // for "no precincts" reaches Postgres as a real parameter and made the whole
  // query fail; more importantly it reads as though an empty scope matches
  // something. An empty scope matches nothing, which is the same fail-closed
  // answer `queries/scope.ts` gives everywhere else.
  const anyOf = (arms: ReturnType<typeof sql>[]) =>
    arms.length === 0 ? sql`false` : arms.reduce((a, b) => sql`${a} or ${b}`)

  const cities = to.scopeCities.map((c) => c.trim().toLowerCase())

  const volunteerInReach = to.countyWide
    ? sql`true`
    : anyOf([
        ...(cities.length > 0 ? [sql`lower(btrim(${volunteers.city})) in ${cities}`] : []),
        ...(to.scopePrecincts.length > 0
          ? [sql`${volunteers.precinct} in ${to.scopePrecincts}`]
          : []),
      ])

  const locationInReach = to.countyWide
    ? sql`true`
    : anyOf([
        ...(cities.length > 0 ? [sql`lower(btrim(${locations.city})) in ${cities}`] : []),
        ...(to.scopeLocationIds.length > 0
          ? [sql`${locations.id} in ${to.scopeLocationIds}`]
          : []),
        ...(to.scopePrecincts.length > 0
          ? [
              sql`exists (
                select 1 from ${locationPrecincts} lp
                where lp.location_id = ${locations.id} and lp.precinct in ${to.scopePrecincts}
              )`,
            ]
          : []),
      ])

  const registrations = await db
    .select({
      firstName: volunteers.firstName,
      lastName: volunteers.lastName,
      city: volunteers.city,
      precinct: volunteers.precinct,
      email: volunteers.email,
      phone: volunteers.cellPhone,
      servedBefore: volunteers.servedBefore,
    })
    .from(volunteers)
    .where(and(gt(volunteers.createdAt, since), volunteerInReach))
    .orderBy(asc(volunteers.lastName))

  const claims = await db
    .select({
      firstName: volunteers.firstName,
      lastName: volunteers.lastName,
      locationName: locations.name,
      city: locations.city,
      startsAt: shifts.startsAt,
      endsAt: shifts.endsAt,
      slot: shiftAssignments.slot,
      assignmentId: shiftAssignments.id,
    })
    .from(shiftAssignments)
    .innerJoin(shifts, eq(shifts.id, shiftAssignments.shiftId))
    .innerJoin(locations, eq(locations.id, shifts.locationId))
    .innerJoin(volunteers, eq(volunteers.id, shiftAssignments.volunteerId))
    .where(and(gt(shiftAssignments.createdAt, since), ne(shiftAssignments.attendance, 'no_show'), locationInReach))
    .orderBy(asc(shifts.startsAt))

  // Where things stand, so the digest answers "what still needs doing" as well
  // as "what happened". Only future shifts in elections still taking sign-ups —
  // a number that includes yesterday is not a worklist.
  const booked = occupiedByShift()
  const [coverage] = await db
    .select({
      total: totalSeats,
      filled: totalOccupied(booked),
    })
    .from(shifts)
    .innerJoin(locations, eq(locations.id, shifts.locationId))
    .innerJoin(elections, eq(elections.id, shifts.electionId))
    .leftJoin(booked, eq(booked.shiftId, shifts.id))
    .where(
      and(eq(elections.shiftSignupsOpen, true), sql`${shifts.startsAt} > now()`, locationInReach),
    )

  // Claims are selected by assignment creation, which a later release does not
  // undo. Verify each one still exists just before sending: the release path
  // deletes the row (cascading its reminders), so absence here means released.
  // Batched in one query rather than per claim — the digest goes to every
  // organiser and the claims overlap.
  const liveIds =
    claims.length === 0
      ? new Set<string>()
      : new Set(
          (
            await db
              .select({ id: shiftAssignments.id })
              .from(shiftAssignments)
              .where(
                inArray(
                  shiftAssignments.id,
                  claims.map((c) => c.assignmentId),
                ),
              )
          ).map((r) => r.id),
        )

  return {
    registrations: registrations.map((r) => ({
      name: `${r.firstName} ${r.lastName}`,
      city: r.city ?? '',
      precinct: r.precinct,
      email: r.email,
      phone: r.phone ?? '',
      servedBefore: r.servedBefore,
    })),
    claims: claims.map((c) => ({
      volunteerName: `${c.firstName} ${c.lastName}`,
      locationName: c.locationName,
      city: c.city,
      date: c.startsAt.toLocaleDateString('en-US', {
        timeZone: ELECTION_TZ,
        weekday: 'short',
        month: 'short',
        day: 'numeric',
      }),
      time: `${formatElectionTime(c.startsAt)} – ${formatElectionTime(c.endsAt)}`,
      slot: c.slot,
      released: !liveIds.has(c.assignmentId),
    })),
    totalSlots: coverage?.total ?? 0,
    openSlots: Math.max(0, (coverage?.total ?? 0) - (coverage?.filled ?? 0)),
  }
}

/**
 * When this job last succeeded.
 *
 * The very first run has nothing to look back at, and a 24-hour default made
 * that first digest report an empty day even when a week of real activity sat
 * behind it — an opening report of "nothing happened" is a poor introduction to
 * something you want people to read. So the first one covers a week: here is
 * where we are, then daily from now on.
 */
const FIRST_RUN_LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000

export async function lastSuccessfulRun(job: string): Promise<Date> {
  const [row] = await db
    .select({ ranAt: cronRuns.ranAt })
    .from(cronRuns)
    .where(and(eq(cronRuns.job, job), eq(cronRuns.ok, true)))
    .orderBy(desc(cronRuns.ranAt))
    .limit(1)

  return row?.ranAt ?? new Date(Date.now() - FIRST_RUN_LOOKBACK_MS)
}

export async function recordRun(job: string, ok: boolean, detail: Record<string, unknown>) {
  await db.insert(cronRuns).values({ job, ok, detail })
}