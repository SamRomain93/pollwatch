import 'server-only'

import { and, eq, gt, isNotNull, ne, sql } from 'drizzle-orm'

import type { AdminScope } from '@/lib/auth/dal'
import { db } from '@/lib/db'
import { volunteerScopeCondition } from '@/lib/queries/scope'
import { shiftAssignments, shifts, volunteers, users } from '@/lib/db/schema'

import { volunteerEmailSuppressed } from './recipient-state'
export { volunteerEmailSuppressed }

/**
 * Volunteers already marked as undeliverable.
 *
 * `email_suppressed_at` is set on addresses that must not be reminded by
 * email — they need a phone call instead. The rows are read from Postgres so
 * the admin pages and the reminder job do not depend on a live vendor. Nothing
 * here contacts an email provider; send failures are recorded on the send
 * itself.
 */

/**
 * Suppressed volunteers who still hold a shift in the future — the only ones
 * that actually need chasing. Someone unreachable with no upcoming shift is
 * not a problem to solve today.
 */
export async function countAtRisk(): Promise<number> {
  const [row] = await db
    .select({ value: sql<number>`count(distinct ${volunteers.id})::int` })
    .from(volunteers)
    .innerJoin(shiftAssignments, eq(shiftAssignments.volunteerId, volunteers.id))
    .innerJoin(shifts, eq(shifts.id, shiftAssignments.shiftId))
    .where(and(volunteerEmailSuppressed, gt(shifts.startsAt, new Date())))
  return row?.value ?? 0
}

/**
 * Names and numbers for the admin warning, so someone can start calling.
 *
 * `scope` is required rather than optional on purpose: this returns a name and a
 * mobile number, rendered as a live tel: link, and it previously had no scope
 * predicate at all — every admin saw every unreachable volunteer in the county.
 * Making the parameter mandatory turns a missed call site into a typecheck
 * failure.
 */
export async function listAtRisk(scope: AdminScope): Promise<
  Array<{ id: string; firstName: string; lastName: string; cellPhone: string | null; email: string; shifts: number }>
> {
  return db
    .select({
      id: volunteers.id,
      firstName: volunteers.firstName,
      lastName: volunteers.lastName,
      cellPhone: volunteers.cellPhone,
      email: volunteers.email,
      shifts: sql<number>`count(${shiftAssignments.id})::int`,
    })
    .from(volunteers)
    .innerJoin(shiftAssignments, eq(shiftAssignments.volunteerId, volunteers.id))
    .innerJoin(shifts, eq(shifts.id, shiftAssignments.shiftId))
    .where(
      and(
        volunteerEmailSuppressed,
        gt(shifts.startsAt, new Date()),
        volunteerScopeCondition(scope),
      ),
    )
    .groupBy(volunteers.id)
    .orderBy(volunteers.lastName)
}

/**
 * Admins whose address is marked undeliverable.
 *
 * Separate from `listAtRisk`, which only finds volunteers holding upcoming
 * shifts. An organiser can be flagged while holding none, and then quietly
 * stops receiving the activity alerts they rely on.
 */
export async function listSuppressedAdmins(): Promise<
  Array<{ username: string; role: string; email: string; reason: string | null }>
> {
  const mailbox = sql<string>`coalesce(${volunteers.email}, ${users.email})`
  const blocked = sql`exists(select 1 from public.notification_mail_suppressions
    where recipient = lower(btrim(${mailbox})))`
  const rows = await db
    .select({
      username: users.username,
      role: users.role,
      email: mailbox,
      reason: sql<string | null>`coalesce(${volunteers.emailSuppressionReason}, (
        SELECT reason FROM public.notification_mail_suppressions WHERE recipient = lower(btrim(${mailbox}))
      ))`,
    })
    .from(users)
    .leftJoin(volunteers, eq(volunteers.id, users.volunteerId))
    .where(and(ne(users.role, 'volunteer'), sql`(${isNotNull(volunteers.emailSuppressedAt)} or ${blocked})`))

  return rows.map((r) => ({ ...r, role: String(r.role) }))
}
