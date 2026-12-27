import { asc, eq, getTableColumns } from 'drizzle-orm'
import { effectiveEmailBlock } from '@/lib/notify/recipient-state'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'

import { toCsv } from '@/lib/csv'
import * as schema from '@/lib/db/schema'
import {
  elections,
  locations,
  shiftAssignments,
  shifts,
  users,
  volunteers,
} from '@/lib/db/schema'
import { formatElectionDate, formatElectionTime, formatUsDate } from '@/lib/time'
import { formatPhone } from '@/lib/validation'

/**
 * Off-platform backup of the data that cannot be recreated.
 *
 * This is a confidential data export, not a complete database recovery mechanism.
 *
 * So this exports the human data as CSV, in a form that opens in Excel and can
 * be re-imported by hand if it ever comes to that. Password hashes are
 * deliberately excluded: a leaked backup should not be an offline cracking
 * target, and an account is trivially recoverable with a password reset.
 */

export type BackupFile = { name: string; content: string }

/**
 * Takes the database as an argument rather than importing it, so the scheduled
 * job and `npm run db:backup` run exactly the same code — a backup script that
 * drifts from the real one is worse than none.
 */
export async function buildBackup(db: NodePgDatabase<typeof schema>): Promise<{
  files: BackupFile[]
  counts: { volunteers: number; assignments: number; accounts: number }
}> {
  const volunteerRows = await db.select({ ...getTableColumns(volunteers), emailSuppressedAt: effectiveEmailBlock }).from(volunteers).orderBy(asc(volunteers.lastName))

  const accountRows = await db
    .select({
      username: users.username,
      role: users.role,
      email: users.email,
      volunteerEmail: volunteers.email,
      isActive: users.isActive,
      createdAt: users.createdAt,
      lastLoginAt: users.lastLoginAt,
    })
    .from(users)
    .leftJoin(volunteers, eq(volunteers.id, users.volunteerId))
    .orderBy(asc(users.username))

  const assignmentRows = await db
    .select({
      election: elections.name,
      date: shifts.startsAt,
      endsAt: shifts.endsAt,
      kind: locations.kind,
      location: locations.name,
      city: locations.city,
      slot: shiftAssignments.slot,
      firstName: volunteers.firstName,
      lastName: volunteers.lastName,
      email: volunteers.email,
      cellPhone: volunteers.cellPhone,
      claimedAt: shiftAssignments.createdAt,
    })
    .from(shiftAssignments)
    .innerJoin(shifts, eq(shifts.id, shiftAssignments.shiftId))
    .innerJoin(elections, eq(elections.id, shifts.electionId))
    .innerJoin(locations, eq(locations.id, shifts.locationId))
    .innerJoin(volunteers, eq(volunteers.id, shiftAssignments.volunteerId))
    .orderBy(asc(shifts.startsAt))

  const stamp = new Date().toISOString().slice(0, 10)

  const files: BackupFile[] = [
    {
      name: `volunteers-${stamp}.csv`,
      content: toCsv(
        [
          'First Name', 'Last Name', 'Date of Birth', 'Street Address', 'Apartment',
          'City', 'State', 'Postal Code', 'Cell Phone', 'Email Address', 'Precinct',
          'Confirmed Local Voter', 'Confirmed Eligibility', 'Poll Watched Before',
          'Prior Experience', 'City Manager', 'Multi-Polling Place Manager',
          'Email Confirmed', 'Email Suppressed', 'Registered',
        ],
        volunteerRows.map((v) => [
          v.firstName, v.lastName, (v.birthdate ? formatUsDate(v.birthdate) : ''), v.street, v.apartment ?? '',
          v.city, v.state, v.postalCode, (v.cellPhone ? formatPhone(v.cellPhone) : ''), v.email, v.precinct ?? '',
          v.confirmedResidentVoter ? 'yes' : 'no',
          v.confirmedEligibility ? 'yes' : 'no',
          v.servedBefore === null ? '' : v.servedBefore ? 'yes' : 'no',
          v.priorExperience ?? '',
          v.cityManager ? 'yes' : 'no',
          v.multiPollingPlaceManager ? 'yes' : 'no',
          v.emailConfirmedAt ? 'yes' : 'no',
          v.emailSuppressedAt ? 'yes' : 'no',
          v.createdAt.toISOString(),
        ]),
      ),
    },
    {
      name: `shift-assignments-${stamp}.csv`,
      content: toCsv(
        ['Election', 'Date', 'Start', 'End', 'Type', 'Location', 'City', 'Role',
         'First Name', 'Last Name', 'Email Address', 'Cell Phone', 'Claimed At'],
        assignmentRows.map((a) => [
          a.election, formatElectionDate(a.date), formatElectionTime(a.date),
          formatElectionTime(a.endsAt),
          a.kind === 'early_voting' ? 'Early Voting' : 'Election Day',
          a.location, a.city, a.slot, a.firstName, a.lastName, a.email,
          (a.cellPhone ? formatPhone(a.cellPhone) : ''), a.claimedAt.toISOString(),
        ]),
      ),
    },
    {
      // Password hashes are excluded on purpose — see the note above.
      name: `accounts-${stamp}.csv`,
      content: toCsv(
        ['Username', 'Role', 'Email', 'Active', 'Created', 'Last Login'],
        accountRows.map((u) => [
          u.username, u.role, u.email ?? u.volunteerEmail ?? '',
          u.isActive ? 'yes' : 'no',
          u.createdAt.toISOString(),
          u.lastLoginAt?.toISOString() ?? '',
        ]),
      ),
    },
  ]

  return {
    files,
    counts: {
      volunteers: volunteerRows.length,
      assignments: assignmentRows.length,
      accounts: accountRows.length,
    },
  }
}