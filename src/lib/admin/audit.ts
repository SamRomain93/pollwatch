import 'server-only'

import { desc } from 'drizzle-orm'

import type { AdminContext } from '@/lib/auth/dal'
import { db } from '@/lib/db'
import { adminAudit } from '@/lib/db/schema'
import { redactEmails } from '@/lib/redact'

/**
 * Who did what, to whom, and whether it was allowed.
 *
 * Delegating write access to captains means changes now happen that the owner
 * did not make and cannot otherwise see. Releasing a shift assignment is
 * destructive and cascades its reminder rows, so without this there is no
 * evidence a slot was ever held.
 *
 * Denials are recorded as well as successes, and are the more interesting half:
 * one captain repeatedly failing to reach another city's volunteers is the
 * clearest signal this system can produce, and it would otherwise be written
 * nowhere at all.
 */

/**
 * Deliberately narrow. `detail` is rendered on a page admins can read, so it
 * must never come to hold a date of birth, a home address or a password hash —
 * which is exactly what would happen the first time someone spread a row into
 * it. Fields are named individually so that adding one is a visible decision.
 */
export type AuditDetail = {
  /** Human-readable subject, e.g. "Jane Smith" or "Example Hall". */
  subject?: string
  /** For shift work: which location and when. */
  location?: string
  when?: string
  slot?: string
  /** For role and scope changes: what it was, what it became. */
  from?: string
  to?: string
  /** Which fields an edit touched — names only, never values. */
  fields?: string[]
  /** Why a denial happened, for the operator reading the log. */
  reason?: string
}

export type AuditOutcome = 'allowed' | 'denied'

export async function writeAudit(
  ctx: AdminContext,
  action: string,
  outcome: AuditOutcome,
  subject?: { type: string; id?: string | null },
  detail: AuditDetail = {},
): Promise<void> {
  try {
    await db.insert(adminAudit).values({
      actorUserId: ctx.user.userId,
      // Denormalised so the trail still reads correctly after the account is
      // renamed, demoted or deleted.
      actorUsername: ctx.user.username,
      actorRole: ctx.role,
      action,
      outcome,
      subjectType: subject?.type ?? null,
      subjectId: subject?.id ?? null,
      detail,
    })
  } catch (error) {
    // An audit failure must not roll back the work it describes, nor surface as
    // an error to the admin — but it must be loud in the server log.
    console.error('[audit] failed to record', action, redactEmails(error))
  }
}

export type AuditRow = {
  id: string
  actorUsername: string
  actorRole: string
  action: string
  outcome: string
  subjectType: string | null
  detail: AuditDetail
  createdAt: Date
}

export async function listAudit(limit = 200): Promise<AuditRow[]> {
  const rows = await db
    .select({
      id: adminAudit.id,
      actorUsername: adminAudit.actorUsername,
      actorRole: adminAudit.actorRole,
      action: adminAudit.action,
      outcome: adminAudit.outcome,
      subjectType: adminAudit.subjectType,
      detail: adminAudit.detail,
      createdAt: adminAudit.createdAt,
    })
    .from(adminAudit)
    .orderBy(desc(adminAudit.createdAt))
    .limit(limit)

  return rows.map((row) => ({ ...row, detail: (row.detail ?? {}) as AuditDetail }))
}
