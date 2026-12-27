import 'server-only'

import { and, asc, eq, ne, sql } from 'drizzle-orm'

import type { AdminScope } from '@/lib/auth/dal'
import { shiftAssignments, waitlist, type SlotRole } from '@/lib/db/schema'
import { notifyReplacements, type Replacement } from './notifications'
import {
  applicantRefusal, bookingRefusal, canPlace, insertSeat, lockPerson, lockTarget,
  scopedLocation, seatCounts, signupRefusal, withStaffing,
  type Person, type Refusal, type SignupCutoff, type StaffingActor, type StaffingTx, type Target,
} from './store'

function replacement(person: Person, assignmentId: string, slot: SlotRole, kind: Replacement['kind']): Replacement {
  return {
    kind, slot, assignmentId, volunteerId: person.id,
    name: `${person.firstName} ${person.lastName}`,
    emailSuppressed: Boolean(person.emailSuppressedAt),
  }
}

/** Must run under the staffing transaction and shift row lock. Count the
 * committed rows once and update the counters only for successful writes. */
export async function fillLocked(tx: StaffingTx, target: Target): Promise<Replacement[]> {
  const now = new Date()
  if (target.endsAt <= now || !target.active) return []
  const counts = await seatCounts(tx, target.id)
  const changes: Replacement[] = []

  // Existing backups have priority for primary seats even after enrollment
  // closes. This is a role change, not a new sign-up, and preserves attendance.
  if (counts.primary < target.primaryCapacity && counts.backup > 0) {
    const backups = await tx.select({ id: shiftAssignments.id, volunteerId: shiftAssignments.volunteerId })
      .from(shiftAssignments)
      .where(and(eq(shiftAssignments.shiftId, target.id), eq(shiftAssignments.slot, 'backup'), ne(shiftAssignments.attendance, 'no_show')))
      .orderBy(asc(shiftAssignments.createdAt), asc(shiftAssignments.id))
    for (const backup of backups) {
      if (counts.primary >= target.primaryCapacity) break
      const person = await lockPerson(tx, backup.volunteerId)
      if (!person || !(await canPlace(tx, target, person)) || await bookingRefusal(tx, target, person.id, backup.id)) continue
      const [updated] = await tx.update(shiftAssignments).set({ slot: 'primary' })
        .where(and(eq(shiftAssignments.id, backup.id), eq(shiftAssignments.slot, 'backup'), ne(shiftAssignments.attendance, 'no_show')))
        .returning({ id: shiftAssignments.id })
      if (!updated) continue
      counts.backup--
      counts.primary++
      changes.push(replacement(person, updated.id, 'primary', 'promotion'))
    }
  }

  if (!target.signupsOpen || (counts.primary >= target.primaryCapacity && counts.backup >= target.backupCapacity)) return changes

  const queue = await tx.select({ id: waitlist.id, volunteerId: waitlist.volunteerId })
    .from(waitlist).where(eq(waitlist.shiftId, target.id))
    .orderBy(asc(waitlist.createdAt), asc(waitlist.id))
  for (const entry of queue) {
    const slot = counts.primary < target.primaryCapacity ? 'primary'
      : counts.primary > 0 && counts.backup < target.backupCapacity ? 'backup' : null
    if (!slot) break
    const person = await lockPerson(tx, entry.volunteerId)
    if (!person || signupRefusal(target, now, person.createdAt)
      || !(await canPlace(tx, target, person)) || await bookingRefusal(tx, target, person.id)) continue
    const id = await insertSeat(tx, target.id, person.id, slot)
    if (!id) continue
    await tx.delete(waitlist).where(eq(waitlist.id, entry.id))
    counts[slot]++
    changes.push(replacement(person, id, slot, 'waitlist'))
  }
  return changes
}

/** Call after a committed no-show (or other external capacity change).
 * Repeated/concurrent calls only notify for the rows they actually changed. */
export async function fillVacancies(shiftId: string): Promise<Replacement[]> {
  const changes = await withStaffing(async (tx) => {
    const target = await lockTarget(tx, shiftId)
    return target ? fillLocked(tx, target) : []
  })
  await notifyReplacements(changes)
  return changes
}

export async function claimSeat(shiftId: string, slot: SlotRole, input: {
  volunteerId: string; scope?: AdminScope; signupCutoff: SignupCutoff; revision: string; command?: boolean
}) {
  const result = await withStaffing(async (tx) => {
    const { scope, volunteerId, signupCutoff } = input
    const target = await lockTarget(tx, shiftId, scope)
    const person = target && await lockPerson(tx, volunteerId, scope)
    const noChanges: Replacement[] = []
    if (!target || !person) return { ok: false, reason: 'denied', changes: noChanges } as const
    const refused = await applicantRefusal(tx, target, person, signupCutoff, input.revision, input.command)
    if (refused) return { ...refused, changes: noChanges }

    // After a capacity increase or committed external release, do not let new
    // direct claims jump the existing queue. Normally releases already filled it.
    const [queued] = await tx.select({ id: waitlist.id }).from(waitlist).where(eq(waitlist.shiftId, shiftId)).limit(1)
    const changes = queued ? await fillLocked(tx, target) : noChanges
    const filledForVolunteer = changes.find((change) => change.volunteerId === person.id)
    if (filledForVolunteer) {
      if (filledForVolunteer.slot === slot) {
        return { ok: true, target, person, assignmentId: filledForVolunteer.assignmentId, changes } as const
      }
      return { ok: false, reason: 'already-booked', target, message: `The waitlist assigned this volunteer as ${filledForVolunteer.slot === 'primary' ? 'a poll watcher' : 'a backup'}.`, changes } as const
    }
    const counts = await seatCounts(tx, shiftId)
    const capacity = slot === 'primary' ? target.primaryCapacity : target.backupCapacity
    if (counts[slot] >= capacity) return { ok: false, reason: 'taken', target, changes } as const
    if (slot === 'backup' && !counts.primary) return { ok: false, reason: 'needs-primary', target, changes } as const
    const assignmentId = await insertSeat(tx, shiftId, person.id, slot, scope)
    if (!assignmentId) return { ok: false, reason: 'denied', target, changes } as const
    await tx.delete(waitlist).where(and(eq(waitlist.shiftId, shiftId), eq(waitlist.volunteerId, person.id)))
    return { ok: true, target, person, assignmentId, changes } as const
  })
  await notifyReplacements(result.changes)
  return result
}

export async function queueForShift(shiftId: string, volunteerId: string, signupCutoff: SignupCutoff, revision: string): Promise<Refusal | { ok: true; target: Target }> {
  return withStaffing(async (tx) => {
    const target = await lockTarget(tx, shiftId)
    const person = target && await lockPerson(tx, volunteerId)
    if (!target || !person) return { ok: false, reason: 'denied' }
    const refused = await applicantRefusal(tx, target, person, signupCutoff, revision)
    if (refused) return refused
    const [existing] = await tx.select({ id: waitlist.id }).from(waitlist)
      .where(and(eq(waitlist.shiftId, shiftId), eq(waitlist.volunteerId, volunteerId)))
    if (existing) return { ok: true, target }

    const counts = await seatCounts(tx, shiftId)
    if (counts.primary < target.primaryCapacity || counts.backup < target.backupCapacity) {
      return { ok: false, reason: 'denied', message: 'This shift has an open seat. Refresh and claim it instead.' }
    }
    await tx.insert(waitlist).values({ shiftId, volunteerId, createdAt: sql`clock_timestamp()` }).onConflictDoNothing()
    return { ok: true, target }
  })
}

export async function leaveQueue(shiftId: string, volunteerId: string) {
  return withStaffing(async (tx) => {
    const target = await lockTarget(tx, shiftId)
    if (!target) return null
    await tx.delete(waitlist).where(and(eq(waitlist.shiftId, shiftId), eq(waitlist.volunteerId, volunteerId)))
    return target
  })
}

/** Deletes only an active assignment; the migration records the cancellation.
 * Capture the role after locking, since a concurrent release can promote it. */
export async function releaseSeat(actor: StaffingActor, assignmentId: string) {
  return withStaffing(async (tx) => {
    const scope = 'scope' in actor ? actor.scope : undefined
    const owner = 'volunteerId' in actor ? eq(shiftAssignments.volunteerId, actor.volunteerId) : undefined
    const [existing] = await tx.select({ shiftId: shiftAssignments.shiftId }).from(shiftAssignments)
      .where(and(eq(shiftAssignments.id, assignmentId), owner))
    if (!existing) return null
    const target = await lockTarget(tx, existing.shiftId, scope)
    if (!target) return null
    const [deleted] = await tx.delete(shiftAssignments).where(and(
      eq(shiftAssignments.id, assignmentId), eq(shiftAssignments.shiftId, target.id), owner,
      scopedLocation(sql`${target.id}::uuid`, scope), ne(shiftAssignments.attendance, 'no_show'),
    )).returning({ volunteerId: shiftAssignments.volunteerId, slot: shiftAssignments.slot })
    if (!deleted) return null
    const person = await lockPerson(tx, deleted.volunteerId)
    if (!person) throw new Error('Released assignment no longer has a volunteer')
    await tx.delete(waitlist).where(and(eq(waitlist.shiftId, target.id), eq(waitlist.volunteerId, person.id)))
    const changes = await fillLocked(tx, target)
    return { target, person, slot: deleted.slot, changes }
  })
}