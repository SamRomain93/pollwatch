import 'server-only'
import { effectiveEmailBlock } from '@/lib/notify/recipient-state'

import { and, asc, count, desc, eq, exists, gte, isNotNull, sql, type SQL } from 'drizzle-orm'
import { db } from '@/lib/db'
import { adminAudit, authTokens, cancellations, elections, locations, shiftAssignments, shifts, users, volunteerCycles, volunteers } from '@/lib/db/schema'
import { easternDateKey } from '@/lib/time'
import type { SessionUser } from '@/lib/auth/session'
import { z } from 'zod'

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]
export const idSchema = z.uuid()
export const PAGE_SIZE = 25
export const REQUEST_CLOSED = 'Collection is closed. No changes were made.'

export function auditFields(actor: Pick<SessionUser, 'userId' | 'username' | 'role'>) {
  return { actorUserId: actor.userId, actorUsername: actor.username, actorRole: actor.role }
}

export async function auditCrew(tx: Tx, actor: Pick<SessionUser, 'userId' | 'username' | 'role'>, action: string,
  subjectType: string, subjectId: string | null, detail: Record<string, unknown> = {}) {
  await tx.insert(adminAudit).values({ ...auditFields(actor), action, outcome: 'allowed', subjectType, subjectId, detail })
}

const cycleFields = {
  trainedAt: volunteerCycles.trainedAt, approval: volunteerCycles.approval, credential: volunteerCycles.credential,
  invitedAt: volunteerCycles.invitedAt, availability: volunteerCycles.availability,
}
export const profileFields = {
  confirmedEligibility: volunteers.confirmedEligibility, emailConfirmedAt: volunteers.emailConfirmedAt,
}
const receiptFields = {
  answers: volunteers.answers, emailSuppressedAt: effectiveEmailBlock,
  invitationStopped: sql<boolean>`exists(select 1 from public.notification_invite_stops stop
    where stop.recipient = lower(btrim(${volunteers.email})))`,
}
export const contactFields = {
  id: volunteers.id, firstName: volunteers.firstName, lastName: volunteers.lastName, email: volunteers.email,
  ...receiptFields,
}
export const pendingActivation = (now: Date) => sql<boolean>`${exists(db.select({ id: authTokens.id }).from(authTokens).where(and(
  eq(authTokens.volunteerId, volunteers.id), eq(authTokens.purpose, 'confirm_email'),
  sql`${authTokens.usedAt} is null`, sql`${authTokens.expiresAt} > ${now.toISOString()}::timestamptz`,
)))}`

const electionFields = {
  id: elections.id, name: elections.name, date: elections.electionDate,
  isActive: elections.isActive, earlyVotingStart: elections.earlyVotingStart, earlyVotingEnd: elections.earlyVotingEnd,
}
export function crewElections() {
  return db.select(electionFields).from(elections).orderBy(desc(elections.electionDate), asc(elections.id))
}

export async function crewRoster(electionId: string | undefined, query: string, page: number) {
  const where = query ? sql`strpos(lower(concat_ws(' ', ${volunteers.firstName}, ${volunteers.lastName}, ${volunteers.email})), ${query.toLowerCase()}) > 0` : undefined
  const [rows, totals] = await Promise.all([
    db.select({ ...contactFields, ...profileFields, accountActive: users.isActive, userId: users.id,
      cycle: cycleFields, pendingActivation: pendingActivation(new Date()),
    }).from(volunteers)
      .leftJoin(users, eq(users.volunteerId, volunteers.id))
      .leftJoin(volunteerCycles, electionId ? and(eq(volunteerCycles.volunteerId, volunteers.id), eq(volunteerCycles.electionId, electionId)) : sql`false`)
      .where(where).orderBy(asc(volunteers.lastName), asc(volunteers.firstName), asc(volunteers.id)).limit(PAGE_SIZE).offset((page - 1) * PAGE_SIZE),
    db.select({ value: count() }).from(volunteers).where(where),
  ])
  return { rows, total: totals[0]?.value ?? 0 }
}

const attendanceFields = {
  id: shiftAssignments.id, slot: shiftAssignments.slot, attendance: shiftAssignments.attendance,
  attendanceAt: shiftAssignments.attendanceAt, start: shifts.startsAt, end: shifts.endsAt,
  electionId: elections.id, election: elections.name, location: locations.name,
  volunteerId: volunteers.id, firstName: volunteers.firstName, lastName: volunteers.lastName,
}
function attendanceQuery(where: SQL | undefined) {
  return db.select(attendanceFields).from(shiftAssignments)
    .innerJoin(shifts, eq(shifts.id, shiftAssignments.shiftId))
    .innerJoin(elections, eq(elections.id, shifts.electionId))
    .innerJoin(locations, eq(locations.id, shifts.locationId))
    .innerJoin(volunteers, eq(volunteers.id, shiftAssignments.volunteerId)).where(where)
}
export async function crewAttendance(electionId: string, page: number) {
  const where = eq(shifts.electionId, electionId)
  const [rows, totals] = await Promise.all([
    attendanceQuery(where).orderBy(asc(shifts.startsAt), asc(locations.name), asc(shiftAssignments.id)).limit(PAGE_SIZE).offset((page - 1) * PAGE_SIZE),
    db.select({ value: count() }).from(shiftAssignments).innerJoin(shifts, eq(shifts.id, shiftAssignments.shiftId)).where(where),
  ])
  return { rows, total: totals[0]?.value ?? 0 }
}

export async function crewHistory(volunteerId: string, page: number) {
  const assignmentWhere = eq(shiftAssignments.volunteerId, volunteerId)
  const cancellationWhere = eq(cancellations.volunteerId, volunteerId)
  const [assignments, releases, totals, releaseTotals] = await Promise.all([
    attendanceQuery(assignmentWhere).orderBy(desc(shifts.startsAt), asc(shiftAssignments.id)).limit(PAGE_SIZE).offset((page - 1) * PAGE_SIZE),
    db.select({ id: cancellations.id, election: elections.name, location: locations.name,
      slot: cancellations.slot, start: cancellations.startsAt, cancelledAt: cancellations.cancelledAt,
    }).from(cancellations).innerJoin(elections, eq(elections.id, cancellations.electionId))
      .leftJoin(locations, eq(locations.id, cancellations.locationId)).where(cancellationWhere)
      .orderBy(desc(cancellations.startsAt), asc(cancellations.id)).limit(PAGE_SIZE).offset((page - 1) * PAGE_SIZE),
    db.select({ value: count() }).from(shiftAssignments).where(assignmentWhere),
    db.select({ value: count() }).from(cancellations).where(cancellationWhere),
  ])
  return { assignments, releases, total: totals[0]?.value ?? 0, releaseTotal: releaseTotals[0]?.value ?? 0 }
}

export async function crewPerson(volunteerId: string) {
  const [[person], cycles] = await Promise.all([
    db.select({ ...contactFields, ...profileFields, accountActive: users.isActive }).from(volunteers)
      .leftJoin(users, eq(users.volunteerId, volunteers.id)).where(eq(volunteers.id, volunteerId)).limit(1),
    db.select({ ...cycleFields, election: electionFields }).from(volunteerCycles)
      .innerJoin(elections, eq(elections.id, volunteerCycles.electionId)).where(eq(volunteerCycles.volunteerId, volunteerId))
      .orderBy(desc(elections.electionDate), asc(elections.id)),
  ])
  return person ? { person, cycles } : null
}

export async function ownAvailability(volunteerId: string, now = new Date()) {
  const today = easternDateKey(now)
  const [[person], cycles] = await Promise.all([
    db.select({ ...contactFields, ...profileFields }).from(volunteers).where(eq(volunteers.id, volunteerId)).limit(1),
    db.select({ ...electionFields, cycle: cycleFields }).from(elections)
      .leftJoin(volunteerCycles, and(eq(volunteerCycles.electionId, elections.id), eq(volunteerCycles.volunteerId, volunteerId)))
      .where(sql`(${elections.isActive} and ${gte(elections.electionDate, today)}) or ${isNotNull(volunteerCycles.id)}`)
      .orderBy(desc(elections.electionDate), asc(elections.id)),
  ])
  return { person, cycles, today }
}
