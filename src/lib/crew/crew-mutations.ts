import 'server-only'

import { and, eq } from 'drizzle-orm'
import type { SessionUser } from '@/lib/auth/session'
import { db } from '@/lib/db'
import { elections, shiftAssignments, shifts, users, volunteerCycles, volunteers } from '@/lib/db/schema'
import { fillVacancies } from '@/lib/shifts/fill'
import { bookingRefusal, withStaffing } from '@/lib/shifts/store'
import { redactEmails } from '@/lib/redact'
import { auditCrew, profileFields } from './store'
import { attendanceChange, INITIAL_CYCLE, qualificationChange, registrationComplete, type AttendanceAction, type QualificationAction } from './workflow'

export async function updateQualification(actor: SessionUser, volunteerId: string, electionId: string, action: QualificationAction) {
  return db.transaction(async tx => {
    const [election] = await tx.select({ id: elections.id }).from(elections).where(eq(elections.id, electionId)).for('share')
    if (!election) return { error: 'That election no longer exists.' }
    const [person] = await tx.select(profileFields).from(volunteers).where(eq(volunteers.id, volunteerId)).for('update')
    if (!person) return { error: 'That volunteer no longer exists.' }
    const [account] = await tx.select({ active: users.isActive }).from(users).where(eq(users.volunteerId, volunteerId)).for('share')
    const key = and(eq(volunteerCycles.electionId, electionId), eq(volunteerCycles.volunteerId, volunteerId))
    const [cycle] = await tx.select().from(volunteerCycles).where(key).for('update')
    const now = new Date()
    const from = cycle ?? INITIAL_CYCLE
    const changes = qualificationChange(from, { ...person, accountActive: account?.active ?? null }, action, now)
    if (!changes) return { error: 'That change is not available. Training, approval and credential issuance require a completed, activated registration in that order.' }
    const values = { ...changes, updatedAt: now }
    await tx.insert(volunteerCycles).values({ volunteerId, electionId, ...values }).onConflictDoUpdate({
      target: [volunteerCycles.electionId, volunteerCycles.volunteerId], set: values,
    })
    await auditCrew(tx, actor, `crew.qualification.${action}`, 'volunteer', volunteerId, {
      electionId, fields: Object.keys(changes), from: `${from.approval} / ${from.credential}`,
      to: `${changes.approval ?? from.approval} / ${changes.credential ?? from.credential}`,
    })
    return { message: 'Election qualification saved.' }
  })
}

function pgCode(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined
  if ('code' in error && typeof error.code === 'string') return error.code
  return 'cause' in error ? pgCode(error.cause) : undefined
}

export async function updateAttendance(actor: SessionUser, assignmentId: string, electionId: string, action: AttendanceAction | 'retry-fill') {
  const result = await withStaffing(async tx => {
    const [assignment] = await tx.select({ shiftId: shiftAssignments.shiftId }).from(shiftAssignments)
      .where(eq(shiftAssignments.id, assignmentId)).limit(1)
    if (!assignment) return { error: 'That assignment is no longer available.' }
    // Match the capacity trigger's shift lock so promotion and reopening serialize.
    const [shift] = await tx.select({ startsAt: shifts.startsAt }).from(shifts).where(and(
      eq(shifts.id, assignment.shiftId), eq(shifts.electionId, electionId),
    )).for('update')
    if (!shift) return { error: 'That assignment is not in the selected election.' }
    const [row] = await tx.select({ id: shiftAssignments.id, attendance: shiftAssignments.attendance,
      volunteerId: shiftAssignments.volunteerId,
    }).from(shiftAssignments).where(and(eq(shiftAssignments.id, assignmentId), eq(shiftAssignments.shiftId, assignment.shiftId))).for('update')
    if (!row) return { error: 'That assignment is no longer available.' }
    const now = new Date()
    if (action === 'retry-fill') {
      if (row.attendance !== 'no_show') return { error: 'Only a recorded no-show can retry vacancy filling.' }
      await auditCrew(tx, actor, 'crew.attendance.retry-fill', 'assignment', row.id, { electionId, shiftId: assignment.shiftId })
      return { fill: assignment.shiftId }
    }
    const next = attendanceChange(row.attendance, action, shift.startsAt, now)
    if (!next) return { error: 'That attendance status changed or this shift has not started.' }
    if (action === 'reopen' && row.attendance === 'no_show') {
      const [person] = await tx.select({ ...profileFields, active: users.isActive,
        trainedAt: volunteerCycles.trainedAt, approval: volunteerCycles.approval, credential: volunteerCycles.credential,
      }).from(volunteers).innerJoin(users, eq(users.volunteerId, volunteers.id))
        .innerJoin(volunteerCycles, and(eq(volunteerCycles.volunteerId, volunteers.id), eq(volunteerCycles.electionId, electionId)))
        .where(eq(volunteers.id, row.volunteerId)).for('share')
      if (!person?.active || !person.emailConfirmedAt || !registrationComplete(person) || !person.trainedAt ||
        person.approval !== 'approved' || person.credential !== 'issued') {
        return { error: 'Restoring this seat requires a qualified volunteer with issued credentials for this election.' }
      }
      if (await bookingRefusal(tx, { id: assignment.shiftId }, row.volunteerId, assignmentId)) {
        return { error: 'Cannot restore this seat. The volunteer already has an overlapping shift.' }
      }
    }
    await tx.update(shiftAssignments).set({ attendance: next, attendanceAt: next === 'pending' ? null : now })
      .where(eq(shiftAssignments.id, assignmentId))
    await auditCrew(tx, actor, `crew.attendance.${action}`, 'assignment', assignmentId,
      { electionId, volunteerId: row.volunteerId, shiftId: assignment.shiftId, from: row.attendance, to: next })
    return next === 'no_show' ? { fill: assignment.shiftId } : { message: 'Attendance saved.' }
  }).catch(error => {
    if (pgCode(error) === '23505') return { error: 'The seat has already been filled. The no-show was not reopened.' }
    if (pgCode(error) === '23514') return { error: 'The current qualification does not allow this change.' }
    throw error
  })
  if ('fill' in result && result.fill) {
    try {
      await fillVacancies(result.fill)
      return { message: action === 'retry-fill' ? 'Vacancies checked again.' : 'No-show recorded. Vacancies checked.' }
    } catch (error) {
      console.error('[crew vacancy fill]', redactEmails(error))
      return { message: 'No-show remains recorded, but vacancy filling failed. Use Retry vacancy fill.' }
    }
  }
  return result
}
