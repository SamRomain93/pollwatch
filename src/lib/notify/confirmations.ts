import 'server-only'

import { and, asc, eq, gt, inArray, isNotNull, isNull, lt, sql } from 'drizzle-orm'

import { generateToken, hashToken } from '@/lib/auth/password'
import { db } from '@/lib/db'
import { adminAlerts, authTokens, volunteers } from '@/lib/db/schema'
import { needsFreshConfirmationLink } from '@/lib/notify/confirmation-link'
import {
  confirmationStatus,
  getCampaignCommanderStatus,
  sendEmail,
  supportsDeliveryChecks,
  type SendResult,
} from '@/lib/notify/email'
import { confirmationEmail, confirmationFailureAlert } from '@/lib/notify/templates'
import { decideDeliveryAction, PENDING_STATUSES } from '@/lib/notify/confirmation-status'
import { siteUrl } from '@/lib/url'
import { redactEmails } from '@/lib/redact'
import { canonicalEmail, CC_POLL_SOURCE } from './delivery'
import { applyMailEvent } from './delivery-store'
import { confirmationAlertDestination } from './alert-recipient'
import { volunteerEmailSuppressed } from './suppression'

const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000

/** One organizer email per outage, not one per sign-up. */
const ALERT_KIND = 'confirmation_failure'

/**
 * Record that we are about to try.
 *
 * `confirmation_failed_at` stays at the first failure so the 24-hour window
 * does not slide forward on every retry. Rows from before this column existed
 * are null and are never selected.
 */
async function noteConfirmationAttempt(volunteerId: string): Promise<void> {
  await db
    .update(volunteers)
    .set({
      confirmationAttemptCount: sql`${volunteers.confirmationAttemptCount} + 1`,
      confirmationFailedAt: sql`coalesce(${volunteers.confirmationFailedAt}, now())`,
      updatedAt: new Date(),
    })
    .where(eq(volunteers.id, volunteerId))
}

async function noteConfirmationSent(volunteerId: string, messageId?: string): Promise<void> {
  await db
    .update(volunteers)
    .set({
      confirmationSentAt: new Date(),
      confirmationFailedAt: null,
      // Only queue IDs from a provider whose status endpoint we implement.
      confirmationMessageId: messageId ?? null,
      confirmationDeliveryStatus: confirmationStatus(messageId),
      confirmationCheckedAt: null,
      updatedAt: new Date(),
    })
    .where(eq(volunteers.id, volunteerId))
}

async function noteConfirmationUnknown(volunteerId: string) {
  // Do not invalidate a possibly delivered link by issuing another on the next cron run.
  await db.update(volunteers).set({
    confirmationDeliveryStatus: 'unknown', confirmationFailedAt: null, updatedAt: new Date(),
  }).where(eq(volunteers.id, volunteerId))
}

async function findUnusedUnexpiredConfirmation(volunteerId: string) {
  return db.query.authTokens.findFirst({
    where: and(
      eq(authTokens.volunteerId, volunteerId),
      eq(authTokens.purpose, 'confirm_email'),
      isNull(authTokens.usedAt),
      gt(authTokens.expiresAt, new Date()),
    ),
    columns: { usedAt: true, expiresAt: true },
  })
}

/**
 * Delete previous links and insert one 7-day confirmation link.
 *
 * Same order as registration: the old rows go first, then a single new token,
 * then the caller sends. A stored row is only a hash, so a link that is
 * missing, used, or expired cannot be put back into an email. A still-valid
 * hash cannot either. One new link is issued either way, and it is the only
 * confirmation link left for this volunteer.
 */
export async function issueConfirmationLink(volunteerId: string): Promise<string> {
  const existing = await findUnusedUnexpiredConfirmation(volunteerId)
  // Registration deletes the volunteer's previous links, then inserts one
  // 7-day confirmation link. Do that when nothing unused and unexpired is
  // left, and also when the only record is a hash that cannot be mailed.
  if (needsFreshConfirmationLink(existing) || existing) {
    await db.delete(authTokens).where(eq(authTokens.volunteerId, volunteerId))
  }

  const token = generateToken()
  await db.insert(authTokens).values({
    volunteerId,
    tokenHash: hashToken(token),
    purpose: 'confirm_email',
    expiresAt: new Date(Date.now() + TOKEN_TTL_MS),
  })
  return token
}

/** One confirmation message. The caller decides what a failure means. */
async function sendConfirmationLink(
  params: {
    volunteerId: string
    to: string
    firstName: string
  },
  options?: { maxAttempts?: number },
): Promise<SendResult> {
  const token = await issueConfirmationLink(params.volunteerId)
  const base = await siteUrl()
  return sendEmail(
    confirmationEmail({
      to: params.to,
      firstName: params.firstName,
      activationUrl: `${base}/sign-in/activate?token=${token}`,
    }),
    options,
  )
}

/**
 * Send the activation link, and remember when it did not go.
 *
 * One message per call. A success clears `confirmation_failed_at`.
 */
export async function deliverConfirmation(params: {
  volunteerId: string
  to: string
  firstName: string
}): Promise<SendResult> {
  try {
    await noteConfirmationAttempt(params.volunteerId)
  } catch (error) {
    console.error(
      'Could not record the confirmation attempt:',
      redactEmails(error instanceof Error ? error.message : error),
    )
  }

  const result = await sendConfirmationLink(params)

  if (result.ok || result.unknown) {
    try {
      if (result.ok) await noteConfirmationSent(params.volunteerId, result.id)
      else await noteConfirmationUnknown(params.volunteerId)
    } catch (error) {
      console.error(
        'Confirmation submission status could not be recorded:',
        redactEmails(error instanceof Error ? error.message : error),
      )
    }
  }

  return result
}

/**
 * Claim the hourly slot, then mail the organizer.
 *
 * The claim happens first. Two sign-ups in the same minute cannot both send,
 * and a burst during an outage stays at one message an hour.
 */
export async function alertConfirmationFailure(params: {
  volunteerName: string
  volunteerEmail: string
  error: string
}): Promise<void> {
  const destination = confirmationAlertDestination()
  if (!destination) return

  const claimed = await db
    .insert(adminAlerts)
    .values({ kind: ALERT_KIND, lastSentAt: new Date() })
    .onConflictDoUpdate({
      target: adminAlerts.kind,
      set: { lastSentAt: sql`now()` },
      setWhere: sql`${adminAlerts.lastSentAt} < now() - interval '1 hour'`,
    })
    .returning({ kind: adminAlerts.kind })

  if (claimed.length === 0) return

  // The verified sender or reply mailbox can belong to a wider team. Send
  // only an operational notice, with no individual, receipt, link or error.
  if (!destination.detailed) {
    const text = 'A confirmation email needs attention. Sign in to the organizer dashboard and check mail delivery.'
    const result = await sendEmail({ to: destination.to, subject: 'Check registration email delivery', text, html: `<p>${text}</p>` })
    if (!result.ok) console.error('Confirmation service notice did not send.')
    return
  }

  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(volunteers)
    .where(
      and(
        isNotNull(volunteers.confirmationFailedAt),
        gt(volunteers.confirmationFailedAt, sql`now() - interval '24 hours'`),
      ),
    )

  const result = await sendEmail(
    confirmationFailureAlert({
      to: destination.to,
      volunteerName: params.volunteerName,
      volunteerEmail: params.volunteerEmail,
      providerError: params.error,
      outstanding: row?.n ?? 1,
    }),
  )

  if (!result.ok) {
    console.error('Confirmation failure alert did not send:', redactEmails(result.error))
  }
}

/**
 * Take one flagged volunteer for this run.
 *
 * The update locks the row. A second cron that already passed the select
 * waits, then sees `updated_at` move and claims nothing, so the person is
 * not mailed twice.
 */
async function claimFailedConfirmation(volunteerId: string): Promise<boolean> {
  const claimed = await db
    .update(volunteers)
    .set({
      confirmationAttemptCount: sql`${volunteers.confirmationAttemptCount} + 1`,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(volunteers.id, volunteerId),
        isNotNull(volunteers.confirmationFailedAt),
        gt(volunteers.confirmationFailedAt, sql`now() - interval '24 hours'`),
        isNull(volunteers.emailConfirmedAt),
        lt(volunteers.updatedAt, sql`now() - interval '2 minutes'`),
      ),
    )
    .returning({ id: volunteers.id })

  return claimed.length > 0
}

/**
 * Re-send confirmation links that failed in the last 24 hours.
 *
 * Only rows with `confirmation_failed_at` set are eligible. That column is
 * null on every registration from before this deploy, so those people are
 * not mailed again. Each claimed volunteer gets one new 7-day link and one
 * email. A success clears the flag, so the next run does not send again.
 */
export async function retryFailedConfirmations(): Promise<{
  considered: number
  sent: number
  failed: number
  skipped: number
}> {
  const due = await db
    .select({
      id: volunteers.id,
      email: volunteers.email,
      firstName: volunteers.firstName,
      lastName: volunteers.lastName,
    })
    .from(volunteers)
    .where(
      and(
        isNotNull(volunteers.confirmationFailedAt),
        gt(volunteers.confirmationFailedAt, sql`now() - interval '24 hours'`),
        isNull(volunteers.emailConfirmedAt),
        sql`NOT ${volunteerEmailSuppressed}`,
        // Leave a registration that is still inside its own send retries.
        lt(volunteers.updatedAt, sql`now() - interval '2 minutes'`),
      ),
    )
    .orderBy(asc(volunteers.confirmationFailedAt))
    .limit(20)

  const deadline = Date.now() + 240_000
  const seen = new Set<string>()
  let sent = 0
  let failed = 0
  let skipped = 0

  for (const row of due) {
    if (Date.now() > deadline || seen.has(row.id)) {
      skipped++
      continue
    }
    seen.add(row.id)

    const claimed = await claimFailedConfirmation(row.id)
    if (!claimed) {
      skipped++
      continue
    }

    try {
      // One provider request. A miss keeps the flag for the next run.
      // A success clears it before this loop moves on, so this pass cannot
      // mail the same person again.
      const result = await sendConfirmationLink(
        {
          volunteerId: row.id,
          to: row.email,
          firstName: row.firstName,
        },
        { maxAttempts: 1 },
      )

      if (result.ok) {
        await noteConfirmationSent(row.id, result.id)
        sent++
        continue
      }

      if (result.unknown) await noteConfirmationUnknown(row.id)
      failed++
      console.error('Confirmation retry failed:', redactEmails(result.error))
      try {
        await alertConfirmationFailure({
          volunteerName: `${row.firstName} ${row.lastName}`,
          volunteerEmail: row.email,
          error: result.error,
        })
      } catch (error) {
        console.error(
          'Could not send the confirmation failure alert:',
          redactEmails(error instanceof Error ? error.message : error),
        )
      }
    } catch (error) {
      failed++
      console.error(
        'Confirmation retry failed:',
        redactEmails(error instanceof Error ? error.message : error),
      )
    }
  }

  return { considered: due.length, sent, failed, skipped }
}

/** A message still queued after this long is treated as stuck and alerted. */
const STUCK_AFTER_MS = 30 * 60 * 1000

export type DeliveryCheckSummary = {
  checked: number
  delivered: number
  pending: number
  retrying: number
  alerted: number
  errors: number
}

/**
 * Poll Campaign Commander for confirmations that were queued but not yet
 * reported delivered. A failed send is flagged for the retry pass that runs
 * right after; a bounce, complaint, unknown outcome, or a message stuck in
 * the queue alerts the organizer once an hour.
 */
export async function checkQueuedConfirmations(): Promise<DeliveryCheckSummary> {
  const summary: DeliveryCheckSummary = {
    checked: 0,
    delivered: 0,
    pending: 0,
    retrying: 0,
    alerted: 0,
    errors: 0,
  }
  if (!supportsDeliveryChecks()) return summary

  const rows = await db
    .select({
      id: volunteers.id,
      email: volunteers.email,
      firstName: volunteers.firstName,
      lastName: volunteers.lastName,
      messageId: volunteers.confirmationMessageId,
      status: volunteers.confirmationDeliveryStatus,
      sentAt: volunteers.confirmationSentAt,
      emailConfirmedAt: volunteers.emailConfirmedAt,
    })
    .from(volunteers)
    .where(
      and(
        isNotNull(volunteers.confirmationMessageId),
        inArray(volunteers.confirmationDeliveryStatus, PENDING_STATUSES),
        // Confirmed volunteers are checked too, so their row shows what the
        // provider actually did. They are never re-sent or alerted.
        gt(volunteers.confirmationSentAt, sql`now() - interval '24 hours'`),
      ),
    )
    .orderBy(sql`${volunteers.confirmationCheckedAt} ASC NULLS FIRST`, asc(volunteers.confirmationSentAt))
    .limit(50)

  for (const row of rows) {
    if (!row.messageId) continue
    summary.checked++
    const result = await getCampaignCommanderStatus(row.messageId)
    const now = new Date()
    const alert = async (error: string) => {
      summary.alerted++
      try {
        await alertConfirmationFailure({
          volunteerName: `${row.firstName} ${row.lastName}`,
          volunteerEmail: row.email,
          error,
        })
      } catch (alertError) {
        console.error(
          'Could not send the confirmation failure alert:',
          redactEmails(alertError instanceof Error ? alertError.message : alertError),
        )
      }
    }

    if (!result.ok) {
      summary.errors++
      console.error('Confirmation status check failed:', redactEmails(result.error))
      await db
        .update(volunteers)
        .set({ confirmationCheckedAt: now })
        .where(eq(volunteers.id, row.id))
      continue
    }

    const action = decideDeliveryAction({
      status: result.status,
      previousStatus: row.status,
      emailConfirmed: row.emailConfirmedAt !== null,
      stuck: Boolean(row.sentAt && now.getTime() - row.sentAt.getTime() > STUCK_AFTER_MS),
    })

    const observed = result.status === 'opened' || result.status === 'clicked' ? 'delivered' : result.status
    if (observed === 'delivered' || observed === 'bounced' || observed === 'complained') {
      try {
        // Only a receipt actually sent to this address may suppress it. Legacy
        // rows or a volunteer whose address changed remain status-only.
        await applyMailEvent({
          source: CC_POLL_SOURCE, eventId: `${observed}:${row.messageId}`, messageId: row.messageId,
          recipient: canonicalEmail(row.email), status: observed,
        })
      } catch {
        // Do not retire the queued check until its suppression is durable.
        summary.errors++
        console.error('[confirmations] failed to record email suppression')
        continue
      }
    }

    if (action.kind === 'retry') {
      summary.retrying++
      // Flag it for retryFailedConfirmations. updated_at is left alone so the
      // retry pass in this same run can claim it.
      await db
        .update(volunteers)
        .set({
          confirmationDeliveryStatus: action.status,
          confirmationCheckedAt: now,
          confirmationFailedAt: now,
        })
        .where(eq(volunteers.id, row.id))
      continue
    }

    if (action.kind === 'pending') summary.pending++
    if (action.kind === 'delivered') summary.delivered++

    await db
      .update(volunteers)
      .set({ confirmationDeliveryStatus: action.status, confirmationCheckedAt: now })
      .where(eq(volunteers.id, row.id))

    if (action.kind === 'alert') {
      await alert(
        `Campaign Commander reported ${action.status}${result.error ? `: ${result.error}` : ''}`,
      )
    } else if (action.kind === 'pending' && action.alertStuck) {
      await alert(`Campaign Commander still reports ${result.status} after 30 minutes`)
    }
  }

  return summary
}
