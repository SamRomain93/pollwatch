import { and, eq, exists, gt, isNotNull, isNull, lte, or, sql } from 'drizzle-orm'

import { safeEqual } from '@/lib/auth/password'
import { getBrand } from '@/lib/brand'
import type { PublicBrand } from '@/lib/brand/profile'
import { recordRun } from '@/lib/notify/digest'
import { REMINDER_OFFSETS_DAYS, SLOT_LABEL } from '@/lib/config'
import { db } from '@/lib/db'
import {
  elections,
  locations,
  remindersSent,
  shiftAssignments,
  shifts,
  volunteers,
  type SlotRole,
} from '@/lib/db/schema'
import { sendEmail } from '@/lib/notify/email'
import { sendSms, smsReminderPolicy } from '@/lib/notify/sms'
import { countAtRisk, volunteerEmailSuppressed } from '@/lib/notify/suppression'
import { reminderEmail, reminderSms } from '@/lib/notify/templates'
import { mapWithConcurrency } from '@/lib/concurrency'
import { easternDateKey } from '@/lib/time'
import { siteUrl } from '@/lib/url'
import { redactEmails } from '@/lib/redact'

/** Reminder runs can take a while when a lot of shifts land on the same day. */
export const maxDuration = 300

/**
 * Emails in flight at once.
 *
 * Limit concurrency to keep large batches within the platform time budget.
 */
const SEND_CONCURRENCY = 10

/** Leave headroom before `maxDuration` so a run reports rather than gets killed. */
const TIME_BUDGET_MS = 240_000

const OFFSET_TO_KIND = { 7: 'week_before', 2: 'two_days_before', 1: 'day_before' } as const
type ReminderKind = (typeof OFFSET_TO_KIND)[keyof typeof OFFSET_TO_KIND]

function addDays(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

/**
 * Daily reminder job.
 *
 * Sends reminders roughly a week, two days, and one day before a shift. Runs
 * once a day and matches on the shift's local calendar date, so it does not
 * matter what time of day the cron fires or whether the run is a few minutes
 * late.
 *
 * Idempotency lives in `reminders_sent`: a row is claimed before the send, and
 * a confirmed refusal leaves an `error` so the next run may retry it. An
 * ambiguous result remains claimed, avoiding another submission.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET
  if (secret) {
    // safeEqual, not !== : a plain comparison short-circuits on the first
    // differing byte, which leaks the secret's prefix to anyone who can time it.
    if (!safeEqual(request.headers.get('authorization') ?? '', `Bearer ${secret}`)) {
      return new Response('Unauthorized', { status: 401 })
    }
  } else {
    return new Response('Scheduled job is not configured', { status: 503 })
  }

  const deadline = Date.now() + TIME_BUDGET_MS
  const today = easternDateKey(new Date())
  const base = await siteUrl()
  // This is only a query shortcut; the transport rechecks current policy,
  // the exact number-bound opt-in and STOP before making each SMS request.
  const smsAvailable = Boolean(await smsReminderPolicy().catch(() => null))
  const smsBrand = smsAvailable ? await getBrand() : null

  // Addresses already marked undeliverable are skipped below. Say so here so
  // a run that sent nothing to them still leaves a trail on /admin.
  const atRisk = await countAtRisk()
  if (atRisk > 0) {
    console.error(
      `[reminders] ${atRisk} volunteer(s) hold upcoming shifts but cannot receive email. ` +
        'They need a phone call — see /admin.',
    )
  }

  // Ascending by offset, so the day-before reminders go first. If a run is ever
  // cut short, the ones dropped should be the week-ahead notices — those still
  // get another chance tomorrow, whereas a day-before reminder retried
  // tomorrow arrives after the shift it was warning about.
  //
  // Each offset owns a band of dates rather than one exact day, and the bands do
  // not overlap: with offsets 7, 2 and 1 the day-before notice covers everything
  // up to tomorrow, the two-day notice covers exactly two days out, and the
  // week-ahead notice covers three to seven. Every future shift therefore falls
  // in exactly one band on any given day.
  //
  // Bands rather than exact dates because a run that fails, times out, or never
  // fires used to skip its batch permanently — the date passes and nothing ever
  // looks back. A band means the next run still catches it, one day late instead
  // of never, without also re-sending notices that already went out.
  const ascending = [...REMINDER_OFFSETS_DAYS].sort((a, b) => a - b)
  const targets = ascending.map((days, index) => ({
    days,
    kind: OFFSET_TO_KIND[days] as ReminderKind,
    // Inclusive upper bound.
    date: addDays(today, days),
    // Exclusive lower bound — the next smaller offset owns everything below it.
    // The smallest offset reaches back to today, so a shift later today that has
    // somehow never been reminded still gets one.
    after: index === 0 ? addDays(today, -1) : addDays(today, ascending[index - 1]),
  }))

  const summary: Record<
    string,
    { considered: number; sent: number; failed: number; skipped: number; sms?: SmsSummary }
  > = {}

  const errors: string[] = []

  for (const target of targets) {
    try {
      await runTarget(target)
    } catch {
      // One rejected query used to abort the whole invocation, so a failure
      // while sending the week-ahead batch silently cancelled the day-before
      // ones behind it — the batch that cannot wait until tomorrow.
      console.error(`[reminders] ${target.kind} failed`)
      errors.push(`${target.kind}: reminder job failed`)
      summary[target.kind] = summary[target.kind] ?? {
        considered: 0,
        sent: 0,
        failed: 0,
        skipped: 0,
      }
    }
  }

  async function runTarget(target: (typeof targets)[number]) {
    const notClaimed = (channel: 'email' | 'sms') => sql<boolean>`NOT ${exists(
      db.select({ one: sql`1` }).from(remindersSent).where(and(
        eq(remindersSent.assignmentId, shiftAssignments.id),
        eq(remindersSent.kind, target.kind),
        eq(remindersSent.channel, channel),
        isNull(remindersSent.error),
      )),
    )}`
    const emailDue = sql<boolean>`NOT ${volunteerEmailSuppressed} AND ${notClaimed('email')}`
    const smsDue = smsBrand
      ? sql<boolean>`(${and(isNotNull(volunteers.cellPhone), isNotNull(volunteers.smsConsentAt),
          sql`${volunteers.smsConsentAt} <= now()`,
          sql`length(btrim(${volunteers.smsConsentText})) > 0`,
          sql`${volunteers.cellPhone} = "volunteers"."sms_consent_phone"`,
          notClaimed('sms'),
        )})`
      : sql<boolean>`false`
    const due = await db
      .select({
        assignmentId: shiftAssignments.id,
        slot: shiftAssignments.slot,
        startsAt: shifts.startsAt,
        endsAt: shifts.endsAt,
        firstName: volunteers.firstName,
        email: volunteers.email,
        volunteerId: volunteers.id,
        cellPhone: volunteers.cellPhone,
        emailDue,
        smsDue,
        electionName: elections.name,
        locationName: locations.name,
        street: locations.street,
        city: locations.city,
        state: locations.state,
        postalCode: locations.postalCode,
      })
      .from(shiftAssignments)
      .innerJoin(shifts, eq(shifts.id, shiftAssignments.shiftId))
      .innerJoin(locations, eq(locations.id, shifts.locationId))
      .innerJoin(elections, eq(elections.id, shifts.electionId))
      .innerJoin(volunteers, eq(volunteers.id, shiftAssignments.volunteerId))
      .where(
        and(
          // On or before the target date, not exactly on it. Matching one exact
          // day meant a run that failed, timed out, or simply did not fire
          // skipped that batch permanently — the reminder's day passes and
          // nothing ever looks back. Now an overdue reminder is still sent, late
          // being better than never for a shift that has not happened yet.
          lte(shifts.shiftDate, target.date),
          gt(shifts.shiftDate, target.after),
          // ...and only while the shift is still ahead of them.
          sql`${shifts.startsAt} > now()`,
          // An email bounce or an earlier email acceptance cannot prevent an
          // independently consented SMS from running, and vice versa.
          or(sql`(${emailDue})`, smsDue),
        ),
      )

    let sent = 0
    let failed = 0
    let skipped = 0
    const sms: SmsSummary = { considered: due.filter((row) => row.smsDue).length, accepted: 0, failed: 0, unknown: 0, skipped: 0 }

    await mapWithConcurrency(due, SEND_CONCURRENCY, async (row) => {
      // Stop cleanly rather than being killed mid-send by the platform, so the
      // summary reports honestly instead of the run just vanishing.
      if (Date.now() > deadline) {
        if (row.emailDue) skipped++
        if (row.smsDue) sms.skipped++
        return
      }

      await Promise.all([
        row.emailDue ? sendEmailReminder(row) : undefined,
        row.smsDue && smsBrand ? sendSmsReminder(row, target, smsBrand).then((outcome) => { sms[outcome]++ }) : undefined,
      ])
    })

    async function sendEmailReminder(row: (typeof due)[number]) {
      const claimed = await claimReminder(row.assignmentId, target.kind, 'email')
      if (!claimed) { skipped++; return }

      const result = await sendEmail(
        reminderEmail({
          to: row.email,
          firstName: row.firstName,
          daysUntil: target.days,
          electionName: row.electionName,
          slot: row.slot,
          slotLabel: SLOT_LABEL[row.slot as SlotRole] ?? row.slot,
          locationName: row.locationName,
          locationAddress: [
            row.street,
            `${row.city}, ${row.state}${row.postalCode ? ` ${row.postalCode}` : ''}`,
          ].join(', '),
          startsAt: row.startsAt,
          endsAt: row.endsAt,
          myShiftsUrl: `${base}/my-shifts`,
        }),
        { maxAttempts: 1 },
      )

      if (result.ok) {
        sent++
        // A receipt links provider acceptance to this reminder, not delivery.
        if (result.id) {
          await db.update(remindersSent).set({ providerMessageId: result.id }).where(eq(remindersSent.id, claimed))
        }
      } else {
        failed++
        console.error(
          `Reminder email failed for assignment ${row.assignmentId}:`,
          redactEmails(result.error),
        )
        if (!result.unknown) {
          await db.update(remindersSent).set({ error: result.error.slice(0, 500) }).where(eq(remindersSent.id, claimed))
        }
      }
    }

    if (skipped > 0) {
      console.error(
        `[reminders] ran out of time with ${skipped} ${target.kind} reminder(s) unsent. ` +
          'They are not marked sent and the next run will pick them up — but for day_before ' +
          'that is too late. Raise SEND_CONCURRENCY or split the cron schedule.',
      )
    }

    summary[target.kind] = { considered: due.filter((row) => row.emailDue).length, sent, failed, skipped, sms }
  }

  const attempted = Object.values(summary).reduce((n, r) => n + r.considered, 0)
  const accepted = Object.values(summary).reduce((n, r) => n + r.sent, 0)
  const smsFailed = Object.values(summary).some((r) => r.sms && (r.sms.failed > 0 || r.sms.unknown > 0))
  const emailFailed = Object.values(summary).some((r) => r.failed > 0)
  const broken = errors.length > 0 || smsFailed || (emailFailed && accepted === 0)

  // `linkBase` is reported so an operator can see, without opening an inbox,
  // what URL the reminder emails actually point at. Getting this wrong is
  // invisible until volunteers start receiving dead links.
  //
  // The status code matters as much as the body: this used to answer 200 even
  // when every send failed, so a run that told nobody anything looked exactly
  // like a quiet day with no shifts due. The backup cron already answers 500 on
  // failure; this one now matches, so the platform's own alerting sees it.
  const body = {
    ranAt: new Date().toISOString(),
    today,
    linkBase: base,
    undeliverable: atRisk,
    summary,
    errors,
  }

  await recordRun('reminders', !broken, {
    sent: accepted,
    considered: attempted,
    failed: Object.values(summary).reduce((n, r) => n + r.failed, 0),
  })

  if (broken) {
    console.error('[reminders] run failed:', redactEmails(body))
    return Response.json(body, { status: 500 })
  }

  return Response.json(body)
}

type DueRow = {
  assignmentId: string
  volunteerId: string
  slot: string
  cellPhone: string | null
  startsAt: Date
  endsAt: Date
  locationName: string
}

type SmsSummary = { considered: number; accepted: number; failed: number; unknown: number; skipped: number }

async function claimReminder(assignmentId: string, kind: ReminderKind, channel: 'email' | 'sms') {
  const [claim] = await db.insert(remindersSent).values({ assignmentId, kind, channel, error: null })
    .onConflictDoUpdate({
      target: [remindersSent.assignmentId, remindersSent.kind, remindersSent.channel],
      set: { sentAt: new Date(), error: null, providerMessageId: null },
      setWhere: isNotNull(remindersSent.error),
    }).returning({ id: remindersSent.id })
  return claim?.id
}

async function sendSmsReminder(
  row: DueRow,
  target: { days: number; kind: ReminderKind },
  brand: PublicBrand,
): Promise<Exclude<keyof SmsSummary, 'considered'>> {
  if (!row.cellPhone) return 'skipped'
  const claimed = await claimReminder(row.assignmentId, target.kind, 'sms')
  if (!claimed) return 'skipped'

  const result = await sendSms({
    to: row.cellPhone,
    volunteerId: row.volunteerId,
    body: reminderSms({
      daysUntil: target.days,
      backup: row.slot === 'backup',
      locationName: row.locationName,
      startsAt: row.startsAt,
      endsAt: row.endsAt,
    }, brand),
  })

  if (result.ok) {
    if (result.id) await db.update(remindersSent).set({ providerMessageId: result.id }).where(eq(remindersSent.id, claimed))
    return 'accepted'
  }
  if (result.unknown) return 'unknown' // Avoid retrying a potentially accepted text.
  await db.update(remindersSent).set({ error: result.error }).where(eq(remindersSent.id, claimed))
  return result.skipped ? 'skipped' : 'failed'
}
