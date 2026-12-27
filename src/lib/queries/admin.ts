import 'server-only'
import { effectiveEmailBlock } from '@/lib/notify/recipient-state'

import { and, asc, count, eq, sql } from 'drizzle-orm'

import type { AdminScope } from '@/lib/auth/dal'
import { db } from '@/lib/db'
import { occupiedByShift, totalOccupied, totalSeats } from '@/lib/queries/seat-totals'
import {
  elections,
  locationPrecincts,
  locations,
  shiftAssignments,
  shifts,
  users,
  volunteers,
  type LocationKind,
} from '@/lib/db/schema'
import { locationScopeCondition, volunteerScopeCondition } from './scope'

export type AdminVolunteerRow = {
  id: string
  firstName: string
  lastName: string
  birthdate: string | null
  street: string | null
  apartment: string | null
  city: string | null
  state: string | null
  postalCode: string | null
  cellPhone: string | null
  email: string
  precinct: string | null
  username: string | null
  accountStatus: 'active' | 'awaiting confirmation'
  emailSuppressed: boolean
  confirmedResidentVoter: boolean
  confirmedEligibility: boolean
  servedBefore: boolean | null
  priorExperience: string | null
  cityManager: boolean
  multiPollingPlaceManager: boolean
  shiftCount: number
  /** Distinct elections this volunteer has taken at least one shift in. */
  electionsServed: number
  /** Most recent election they signed up for, for "who can we call again?" */
  lastElection: string | null
  registeredAt: Date
}

/** Volunteer roster, scoped for captains, ordered by last name. */
export async function listVolunteers(scope: AdminScope): Promise<AdminVolunteerRow[]> {
  // One expression, shared with every mutation gate, so read access and write
  // access cannot drift apart.
  const scopeCondition = volunteerScopeCondition(scope)
  // Access to a person does not grant access to their shifts in other regions.
  const history = sql`from ${shiftAssignments} a
    join ${shifts} sh on sh.id = a.shift_id
    join ${locations} on ${locations.id} = sh.location_id
    join ${elections} e on e.id = sh.election_id
    where a.volunteer_id = ${volunteers.id} and ${locationScopeCondition(scope)}`

  const rows = await db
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
      confirmedResidentVoter: volunteers.confirmedResidentVoter,
      confirmedEligibility: volunteers.confirmedEligibility,
      servedBefore: volunteers.servedBefore,
      priorExperience: volunteers.priorExperience,
      cityManager: volunteers.cityManager,
      multiPollingPlaceManager: volunteers.multiPollingPlaceManager,
      username: users.username,
      emailSuppressedAt: effectiveEmailBlock,
      emailConfirmedAt: volunteers.emailConfirmedAt,
      registeredAt: volunteers.createdAt,
      shiftCount: sql<number>`(select count(*)::int ${history})`,
      electionsServed: sql<number>`(select count(distinct sh.election_id)::int ${history})`,
      lastElection: sql<string | null>`(select e.name ${history} order by e.election_date desc, e.id desc limit 1)`,
    })
    .from(volunteers)
    .leftJoin(users, eq(users.volunteerId, volunteers.id))
    .where(scopeCondition)
    .orderBy(asc(volunteers.lastName), asc(volunteers.firstName))

  return rows.map((row) => ({
    ...row,
    emailSuppressed: row.emailSuppressedAt !== null,
    accountStatus: row.username ? ('active' as const) : ('awaiting confirmation' as const),
  }))
}

export type CoverageRow = {
  electionId: string
  electionName: string
  electionSlug: string
  locationId: string
  locationName: string
  city: string
  kind: LocationKind
  slug: string
  precincts: string[]
  totalSlots: number
  filledSlots: number
  /** Drives ordering: an election nobody can staff belongs below one they can. */
  signupsOpen: boolean
}

export async function listCoverage(scope: AdminScope): Promise<CoverageRow[]> {
  const booked = occupiedByShift()
  const scopeCondition = locationScopeCondition(scope)

  const rows = await db
    .select({
      electionId: elections.id,
      electionName: elections.name,
      electionSlug: elections.slug,
      locationId: locations.id,
      locationName: locations.name,
      city: locations.city,
      kind: locations.kind,
      slug: locations.slug,
      signupsOpen: elections.shiftSignupsOpen,
      totalSlots: totalSeats,
      filledSlots: totalOccupied(booked),
    })
    .from(locations)
    .innerJoin(shifts, eq(shifts.locationId, locations.id))
    .innerJoin(elections, eq(elections.id, shifts.electionId))
    .leftJoin(booked, eq(booked.shiftId, shifts.id))
    .where(scopeCondition)
    .groupBy(elections.id, locations.id)
    .orderBy(asc(elections.electionDate), asc(locations.kind), asc(locations.city), asc(locations.name))

  const precinctRows = await db
    .select({ locationId: locationPrecincts.locationId, precinct: locationPrecincts.precinct })
    .from(locationPrecincts)
    .orderBy(asc(locationPrecincts.precinct))

  const byLocation = new Map<string, string[]>()
  for (const row of precinctRows) {
    const list = byLocation.get(row.locationId) ?? []
    list.push(row.precinct)
    byLocation.set(row.locationId, list)
  }

  return rows.map((row) => ({
    electionId: row.electionId,
    electionName: row.electionName,
    electionSlug: row.electionSlug,
    locationId: row.locationId,
    locationName: row.locationName,
    city: row.city,
    kind: row.kind,
    slug: row.slug,
    signupsOpen: row.signupsOpen,
    precincts: byLocation.get(row.locationId) ?? [],
    totalSlots: row.totalSlots,
    filledSlots: row.filledSlots,
  }))
}

export type AssignmentRow = {
  electionName: string
  locationName: string
  locationKind: LocationKind
  city: string
  precincts: string
  shiftDate: string
  startsAt: Date
  endsAt: Date
  slot: string
  attendance: string
  firstName: string
  lastName: string
  cellPhone: string | null
  email: string
  volunteerPrecinct: string | null
}

/** Every claimed slot, for the shift-assignment CSV. */
export async function listAssignments(scope: AdminScope): Promise<AssignmentRow[]> {
  const scopeCondition = locationScopeCondition(scope)

  const rows = await db
    .select({
      locationId: locations.id,
      electionName: elections.name,
      locationName: locations.name,
      locationKind: locations.kind,
      city: locations.city,
      shiftDate: shifts.shiftDate,
      startsAt: shifts.startsAt,
      endsAt: shifts.endsAt,
      slot: shiftAssignments.slot,
      attendance: shiftAssignments.attendance,
      firstName: volunteers.firstName,
      lastName: volunteers.lastName,
      cellPhone: volunteers.cellPhone,
      email: volunteers.email,
      volunteerPrecinct: volunteers.precinct,
    })
    .from(shiftAssignments)
    .innerJoin(shifts, eq(shifts.id, shiftAssignments.shiftId))
    .innerJoin(locations, eq(locations.id, shifts.locationId))
    .innerJoin(elections, eq(elections.id, shifts.electionId))
    .innerJoin(volunteers, eq(volunteers.id, shiftAssignments.volunteerId))
    .where(scopeCondition)
    .orderBy(asc(shifts.startsAt), asc(locations.city), asc(locations.name), asc(shiftAssignments.slot))

  const precinctRows = await db
    .select({ locationId: locationPrecincts.locationId, precinct: locationPrecincts.precinct })
    .from(locationPrecincts)
    .orderBy(asc(locationPrecincts.precinct))

  const byLocation = new Map<string, string[]>()
  for (const row of precinctRows) {
    const list = byLocation.get(row.locationId) ?? []
    list.push(row.precinct)
    byLocation.set(row.locationId, list)
  }

  return rows.map(({ locationId, ...row }) => ({
    ...row,
    precincts: (byLocation.get(locationId) ?? []).join(' '),
  }))
}

export async function adminTotals(scope: AdminScope) {
  const locationCondition = locationScopeCondition(scope)
  const volunteerCondition = volunteerScopeCondition(scope)

  // These two counts previously had no WHERE clause at all, while the page above
  // them told a captain "numbers below cover only the locations assigned to
  // you". A count is a small leak but it is still a leak: it tells a Exampleton
  // captain how many volunteers exist in Sample City.
  const [volunteerRow] = await db.select({ value: count() }).from(volunteers).where(volunteerCondition)
  const [activeRow] = await db
    .select({ value: count() })
    .from(users)
    .innerJoin(volunteers, eq(volunteers.id, users.volunteerId))
    .where(and(eq(users.role, 'volunteer'), volunteerCondition))

  // Exclude closed elections from coverage counts.
  const booked = occupiedByShift()
  const [slotRow] = await db
    .select({
      totalSlots: totalSeats,
      filled: totalOccupied(booked),
    })
    .from(locations)
    .innerJoin(shifts, eq(shifts.locationId, locations.id))
    .innerJoin(elections, eq(elections.id, shifts.electionId))
    .leftJoin(booked, eq(booked.shiftId, shifts.id))
    .where(and(locationCondition, eq(elections.isActive, true), eq(elections.shiftSignupsOpen, true)))

  return {
    volunteers: volunteerRow?.value ?? 0,
    activeAccounts: activeRow?.value ?? 0,
    totalSlots: slotRow?.totalSlots ?? 0,
    filledSlots: slotRow?.filled ?? 0,
  }
}