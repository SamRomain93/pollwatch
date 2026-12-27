import 'server-only'

import { and, eq, isNull, ne } from 'drizzle-orm'

import { db } from '@/lib/db'
import { locations, shiftAssignments, shifts, volunteers, type SlotRole } from '@/lib/db/schema'
import { sendEmail } from '@/lib/notify/email'
import { promotedToPollWatcherEmail, waitlistAssignmentEmail } from '@/lib/notify/templates'
import { formatElectionDate, formatShiftRange } from '@/lib/time'
import { siteUrl } from '@/lib/url'

export type Promotion = { assignmentId: string; volunteerId: string; name: string }
export type Replacement = Promotion & {
  kind: 'promotion' | 'waitlist'
  slot: SlotRole
  emailSuppressed: boolean
}

/** A failed notice must not turn a committed seat change into a reported failure. */
export async function notifyReplacements(changes: Replacement[]): Promise<void> {
  for (const change of changes) {
    if (change.emailSuppressed) continue
    try {
      // A move can preserve the assignment ID. Never render from the old shift.
      const [current] = await db.select({
        email: volunteers.email, firstName: volunteers.firstName, lastName: volunteers.lastName,
        locationName: locations.name, startsAt: shifts.startsAt, endsAt: shifts.endsAt,
      }).from(shiftAssignments)
        .innerJoin(volunteers, eq(volunteers.id, shiftAssignments.volunteerId))
        .innerJoin(shifts, eq(shifts.id, shiftAssignments.shiftId))
        .innerJoin(locations, eq(locations.id, shifts.locationId))
        .where(and(eq(shiftAssignments.id, change.assignmentId), eq(shiftAssignments.slot, change.slot),
          eq(shiftAssignments.volunteerId, change.volunteerId), ne(shiftAssignments.attendance, 'no_show'),
          isNull(volunteers.emailSuppressedAt)))
      if (!current) continue
      const details = {
        to: current.email, name: `${current.firstName} ${current.lastName}`, locationName: current.locationName,
        date: formatElectionDate(current.startsAt), time: formatShiftRange(current.startsAt, current.endsAt),
        myShiftsUrl: `${await siteUrl()}/my-shifts`,
      }
      const message = change.kind === 'promotion' ? promotedToPollWatcherEmail(details)
        : waitlistAssignmentEmail({ ...details, slot: change.slot })
      const result = await sendEmail(message, { maxAttempts: 1 })
      if (!result.ok) console.warn('[staffing] A replacement notification could not be sent.')
    } catch {
      console.warn('[staffing] A replacement notification could not be sent.')
    }
  }
}
