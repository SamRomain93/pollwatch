import 'server-only'

import { and, asc, desc, eq, gt, lt, ne, or, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { cancellations, elections, locationPrecincts, locations, shiftAssignments, shifts, volunteers, volunteerCycles, waitlist } from '@/lib/db/schema'
import { newSignupsClosed } from '@/lib/signups'
import { bookingRevision, bookingSite } from '@/lib/shifts/revision'
import { ELECTION_TZ, easternDateKey } from '@/lib/time'
import { coverage, coverageFromCounts, matchReplacements, ready, summarize } from './model'

const electionFields = { id: elections.id, name: elections.name, date: elections.electionDate, active: elections.isActive }
const shiftFields = {
  id: shifts.id, locationId: shifts.locationId, date: shifts.shiftDate, startsAt: shifts.startsAt,
  endsAt: shifts.endsAt, primaryCapacity: shifts.primaryCapacity, backupCapacity: shifts.backupCapacity,
}
const readiness = { approval: volunteerCycles.approval, credential: volunteerCycles.credential, trainedAt: volunteerCycles.trainedAt }
const assignmentFields = { shiftId: shiftAssignments.shiftId, slot: shiftAssignments.slot, attendance: shiftAssignments.attendance }
const stringifyShift = <T extends { startsAt: Date; endsAt: Date }>({ startsAt, endsAt, ...row }: T) =>
  ({ ...row, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() })
const stringifyReadiness = <T extends { trainedAt: Date | null }>({ trainedAt, ...row }: T) =>
  ({ ...row, trainedAt: trainedAt?.toISOString() ?? null })
const consistent = { isolationLevel: 'repeatable read', accessMode: 'read only' } as const

function groupBy<T>(rows: readonly T[], key: (row: T) => string) {
  const groups = new Map<string, T[]>()
  for (const row of rows) {
    const id = key(row)
    const group = groups.get(id)
    if (group) group.push(row)
    else groups.set(id, [row])
  }
  return groups
}

/** County-only readers. The command route re-derives authorization for each call. */
export async function readDashboard(electionId?: string) {
  return db.transaction(async (tx) => {
    const now = new Date()
    const options = await tx.select(electionFields).from(elections).orderBy(desc(elections.electionDate), asc(elections.name), asc(elections.id))
    const today = easternDateKey(now)
    const selected = electionId
      ? options.find((option) => option.id === electionId)
      : options.filter((option) => option.active && option.date >= today).at(-1) ?? options[0]
    if (electionId && !selected) return null
    const baseline = { elections: options, election: selected ?? null, generatedAt: now.toISOString(), timeZone: ELECTION_TZ }
    if (!selected) return { ...baseline, shifts: [], sites: [], summary: summarize([]), cancellations: [], cancellationCount: 0 }

    const site = {
      id: locations.id, name: locations.name, city: locations.city, kind: locations.kind,
      latitude: locations.latitude, longitude: locations.longitude,
    }
    const rows = await tx.select({ ...shiftFields, site }).from(shifts)
      .innerJoin(locations, eq(locations.id, shifts.locationId)).where(eq(shifts.electionId, selected.id))
      .orderBy(asc(shifts.startsAt), asc(locations.name), asc(shifts.id))
    const precinctRows = await tx.select({ locationId: locationPrecincts.locationId, precinct: locationPrecincts.precinct })
      .from(locationPrecincts).where(sql`exists (select 1 from ${shifts} where ${shifts.electionId} = ${selected.id} and ${shifts.locationId} = ${locationPrecincts.locationId})`)
      .orderBy(asc(locationPrecincts.precinct))
    const assignments = await tx.select({ ...assignmentFields, ...readiness }).from(shiftAssignments)
      .innerJoin(shifts, eq(shifts.id, shiftAssignments.shiftId))
      .leftJoin(volunteerCycles, and(eq(volunteerCycles.volunteerId, shiftAssignments.volunteerId), eq(volunteerCycles.electionId, selected.id)))
      .where(eq(shifts.electionId, selected.id))
    const waiting = await tx.select({ shiftId: waitlist.shiftId, count: sql<number>`count(*)::int` }).from(waitlist)
      .innerJoin(shifts, eq(shifts.id, waitlist.shiftId)).where(eq(shifts.electionId, selected.id)).groupBy(waitlist.shiftId)
    const releases = await tx.select({
      id: cancellations.id, shiftId: cancellations.shiftId, slot: cancellations.slot,
      startsAt: cancellations.startsAt, cancelledAt: cancellations.cancelledAt, siteName: locations.name,
    }).from(cancellations).leftJoin(locations, eq(locations.id, cancellations.locationId))
      .where(eq(cancellations.electionId, selected.id)).orderBy(desc(cancellations.cancelledAt), asc(cancellations.id)).limit(20)
    const [cancellation] = await tx.select({ count: sql<number>`count(*)::int` }).from(cancellations).where(eq(cancellations.electionId, selected.id))

    const precincts = groupBy(precinctRows, (row) => row.locationId)
    const byShift = groupBy(assignments, (row) => row.shiftId)
    const waitCount = new Map(waiting.map((row) => [row.shiftId, row.count]))
    const sites = new Map<string, (typeof rows)[number]['site']>()
    const details = rows.map(({ site, ...row }) => {
      sites.set(site.id, site)
      const shift = stringifyShift(row)
      const roster = byShift.get(shift.id) ?? []
      return { ...shift, ...coverage(shift, roster, waitCount.get(shift.id) ?? 0, now),
        readinessReview: roster.filter((person) => person.attendance !== 'no_show' && !ready(stringifyReadiness(person), now)).length }
    })
    return {
      ...baseline, shifts: details, summary: summarize(details),
      sites: [...sites.values()].map((site) => ({ ...site, precincts: (precincts.get(site.id) ?? []).map((row) => row.precinct) })),
      cancellationCount: cancellation.count,
      cancellations: releases.map((row) => ({ ...row, startsAt: row.startsAt.toISOString(), cancelledAt: row.cancelledAt.toISOString() })),
    }
  }, consistent)
}

export async function readMatch(electionId: string, shiftId: string) {
  return db.transaction(async (tx) => {
    const now = new Date()
    const [row] = await tx.select({ ...shiftFields, signupsOpen: elections.shiftSignupsOpen, kind: locations.kind, active: elections.isActive, site: bookingSite })
      .from(shifts).innerJoin(elections, eq(elections.id, shifts.electionId)).innerJoin(locations, eq(locations.id, shifts.locationId))
      .where(and(eq(shifts.electionId, electionId), eq(shifts.id, shiftId)))
    if (!row) return null
    const { signupsOpen, site, kind, active, ...shiftRow } = row
    const shift = stringifyShift(shiftRow)
    const roster = await tx.select(assignmentFields).from(shiftAssignments).where(eq(shiftAssignments.shiftId, shiftId))
    const queue = await tx.select({ volunteerId: waitlist.volunteerId, createdAt: waitlist.createdAt }).from(waitlist)
      .where(eq(waitlist.shiftId, shiftId)).orderBy(asc(waitlist.createdAt), asc(waitlist.id))
    const status = coverage(shift, roster, queue.length, now)
    const hasVacancy = status.primaryOpen > 0 || (status.primary > 0 && status.backupOpen > 0)
    const canAssign = active && signupsOpen && row.startsAt > now && hasVacancy && !newSignupsClosed(kind, shift.date, now)
    const base = { ...status, shift, siteName: site.name, canAssign, revision: bookingRevision(row, site) }
    if (!active || row.endsAt <= now || !hasVacancy) return { ...base, candidates: [] }

    const people = await tx.select({ id: volunteers.id, first: volunteers.firstName, last: volunteers.lastName,
      ...readiness, availability: volunteerCycles.availability, confirmedEligibility: volunteers.confirmedEligibility }).from(volunteerCycles)
      .innerJoin(volunteers, eq(volunteers.id, volunteerCycles.volunteerId))
      .where(and(eq(volunteerCycles.electionId, electionId), eq(volunteers.confirmedEligibility, true),
        eq(volunteerCycles.approval, 'approved'), eq(volunteerCycles.credential, 'issued')))
    // No election predicate on bookings: another election can occupy the same time.
    const bookings = await tx.select({ id: shifts.id, startsAt: shifts.startsAt, endsAt: shifts.endsAt,
      attendance: shiftAssignments.attendance, volunteerId: shiftAssignments.volunteerId }).from(shiftAssignments)
      .innerJoin(shifts, eq(shifts.id, shiftAssignments.shiftId))
      .innerJoin(volunteerCycles, and(eq(volunteerCycles.volunteerId, shiftAssignments.volunteerId), eq(volunteerCycles.electionId, electionId)))
      .where(or(eq(shifts.id, shiftId), and(ne(shiftAssignments.attendance, 'no_show'), lt(shifts.startsAt, row.endsAt), gt(shifts.endsAt, row.startsAt))))
    const candidates = matchReplacements(shift,
      people.map(({ first, last, ...person }) => ({ ...stringifyReadiness(person), name: `${first} ${last}` })),
      bookings.map(stringifyShift), queue.map((item) => ({ ...item, createdAt: item.createdAt.toISOString() })), ELECTION_TZ, now)
    return { ...base, candidates }
  }, consistent)
}

export async function readContact(volunteerId: string) {
  const [person] = await db.select({ email: volunteers.email }).from(volunteers).where(eq(volunteers.id, volunteerId))
  return person?.email ?? null
}

export async function readSheet(electionId: string, date?: string) {
  return db.transaction(async (tx) => {
    const now = new Date()
    const [election] = await tx.select(electionFields).from(elections).where(eq(elections.id, electionId))
    if (!election) return null
    const days = await tx.selectDistinct({ date: shifts.shiftDate }).from(shifts).where(eq(shifts.electionId, electionId)).orderBy(asc(shifts.shiftDate))
    const dates = days.map((day) => day.date)
    const selectedDate = date ?? dates.find((value) => value >= easternDateKey(now)) ?? dates.at(-1) ?? null
    const base = { election, dates, selectedDate, generatedAt: now.toISOString(), timeZone: ELECTION_TZ }
    if (!selectedDate || !dates.includes(selectedDate)) return { ...base, shifts: [] }
    const shiftRows = await tx.select({ ...shiftFields, siteName: locations.name, street: locations.street, city: locations.city, state: locations.state })
      .from(shifts).innerJoin(locations, eq(locations.id, shifts.locationId))
      .where(and(eq(shifts.electionId, electionId), eq(shifts.shiftDate, selectedDate))).orderBy(asc(locations.city), asc(locations.name), asc(shifts.startsAt), asc(shifts.id))
    const people = await tx.select({ ...assignmentFields, firstName: volunteers.firstName, lastName: volunteers.lastName,
      phone: volunteers.cellPhone, ...readiness }).from(shiftAssignments)
      .innerJoin(shifts, eq(shifts.id, shiftAssignments.shiftId)).innerJoin(volunteers, eq(volunteers.id, shiftAssignments.volunteerId))
      .leftJoin(volunteerCycles, and(eq(volunteerCycles.volunteerId, volunteers.id), eq(volunteerCycles.electionId, electionId)))
      .where(and(eq(shifts.electionId, electionId), eq(shifts.shiftDate, selectedDate)))
      .orderBy(asc(shiftAssignments.slot), asc(volunteers.lastName), asc(volunteers.firstName))
    const byShift = groupBy(people, (person) => person.shiftId)
    return { ...base, shifts: shiftRows.map((row) => {
      const roster = (byShift.get(row.id) ?? []).map(stringifyReadiness)
      const shift = stringifyShift(row)
      return { ...shift, ...coverage(shift, roster, 0, now), roster }
    }) }
  }, consistent)
}

export async function readReports() {
  return db.transaction(async (tx) => {
    const now = new Date()
    const options = await tx.select(electionFields).from(elections).orderBy(desc(elections.electionDate), asc(elections.name), asc(elections.id))
    const stats = await tx.select({ electionId: shifts.electionId, startsAt: shifts.startsAt, endsAt: shifts.endsAt,
      primaryCapacity: shifts.primaryCapacity, backupCapacity: shifts.backupCapacity,
      primary: sql<number>`(count(*) filter (where ${shiftAssignments.slot} = 'primary' and ${shiftAssignments.attendance} <> 'no_show'))::int`,
      backup: sql<number>`(count(*) filter (where ${shiftAssignments.slot} = 'backup' and ${shiftAssignments.attendance} <> 'no_show'))::int`,
      checkedIn: sql<number>`(count(*) filter (where ${shiftAssignments.attendance} = 'checked_in'))::int`,
      noShows: sql<number>`(count(*) filter (where ${shiftAssignments.attendance} = 'no_show'))::int`,
    }).from(shifts).leftJoin(shiftAssignments, eq(shiftAssignments.shiftId, shifts.id)).groupBy(shifts.id)
    const releases = await tx.select({ electionId: cancellations.electionId, count: sql<number>`count(*)::int` }).from(cancellations).groupBy(cancellations.electionId)
    const queues = await tx.select({ electionId: shifts.electionId, count: sql<number>`count(*)::int` }).from(waitlist)
      .innerJoin(shifts, eq(shifts.id, waitlist.shiftId)).groupBy(shifts.electionId)
    const byElection = groupBy(stats, (row) => row.electionId)
    const byRelease = new Map(releases.map((row) => [row.electionId, row.count]))
    const byQueue = new Map(queues.map((row) => [row.electionId, row.count]))
    return { generatedAt: now.toISOString(), timeZone: ELECTION_TZ, elections: options.map((election) => {
      const rows = byElection.get(election.id) ?? []
      const summary = summarize(rows.map(({ primary, backup, checkedIn, noShows, ...shift }) =>
        coverageFromCounts(stringifyShift(shift), { primary, backup, checkedIn, noShows, waiting: 0 }, now)))
      return { ...election, ...summary, shifts: rows.length, cancellations: byRelease.get(election.id) ?? 0, waiting: byQueue.get(election.id) ?? 0 }
    }) }
  }, consistent)
}

export type Dashboard = NonNullable<Awaited<ReturnType<typeof readDashboard>>>
export type ReplacementMatch = NonNullable<Awaited<ReturnType<typeof readMatch>>>
export type Sheet = NonNullable<Awaited<ReturnType<typeof readSheet>>>
export type Reports = Awaited<ReturnType<typeof readReports>>
