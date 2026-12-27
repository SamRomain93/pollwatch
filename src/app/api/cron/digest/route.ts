import { ELECTION_TZ } from '@/lib/time'
import { safeEqual } from '@/lib/auth/password'
import { mapWithConcurrency } from '@/lib/concurrency'
import {
  buildDigest,
  digestRecipients,
  lastSuccessfulRun,
  recordRun,
  type DigestRecipient,
} from '@/lib/notify/digest'
import { sendEmail } from '@/lib/notify/email'
import { dailyDigestEmail } from '@/lib/notify/templates'
import { siteUrl } from '@/lib/url'
import { redactEmails } from '@/lib/redact'

const JOB = 'digest'

/**
 * One email a day to each organiser, covering their own areas.
 *
 * Runs after the reminder job rather than inside it. A digest that fails must
 * not take the reminders with it: one is a convenience, the other is the reason
 * volunteers turn up.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET
  if (secret) {
    if (!safeEqual(request.headers.get('authorization') ?? '', `Bearer ${secret}`)) {
      return new Response('Unauthorized', { status: 401 })
    }
  } else {
    return new Response('Scheduled job is not configured', { status: 503 })
  }

  // The cycle is over and nobody needs a daily email about it. The job stays
  // wired so it can be switched back on for the next cycle from the Vercel
  // environment, without a code change or a deploy of new logic.
  if (process.env.DIGEST_PAUSED === '1') {
    return Response.json({ ok: true, paused: true })
  }

  // Since this job last SUCCEEDED, not a fixed 24 hours. A missed or failed run
  // then reports two days of activity rather than losing one silently.
  const since = await lastSuccessfulRun(JOB)
  const base = await siteUrl()
  const sinceLabel = since.toLocaleString('en-US', {
    timeZone: ELECTION_TZ,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })

  let recipients: DigestRecipient[] = []
  try {
    recipients = await digestRecipients()
  } catch (error) {
    await recordRun(JOB, false, { error: String(error) })
    console.error('[digest] could not resolve recipients', redactEmails(error))
    return Response.json({ ok: false, error: String(error) }, { status: 500 })
  }

  const results = await mapWithConcurrency(recipients, 5, async (to) => {
    try {
      const digest = await buildDigest(to, since)

      // A captain with nothing in their areas and nothing to chase gets no
      // email. A daily "nothing happened" is how a digest becomes something
      // people filter away, taking the useful ones with it. Released claims
      // do not count: a digest whose only news is "someone took a shift and
      // then gave it back" is the same nothing, said at greater length.
      const liveClaims = digest.claims.filter((c) => !c.released)
      // Nothing new means nothing to say, for organisers with a scope and for
      // the county-wide ones too. A daily "nothing happened" is how a digest
      // becomes something people filter away, taking the useful ones with it.
      const worthSending = digest.registrations.length > 0 || liveClaims.length > 0

      if (!worthSending) return { username: to.username, skipped: true as const }

      const areaLabel = to.countyWide
        ? 'All locations'
        : [...to.scopeCities, ...to.scopePrecincts.map((p) => `precinct ${p}`)].join(', ') ||
          'your assigned areas'

      const result = await sendEmail(
        dailyDigestEmail({
          to: to.email,
          areaLabel,
          registrations: digest.registrations,
          claims: digest.claims,
          openSlots: digest.openSlots,
          totalSlots: digest.totalSlots,
          sinceLabel,
          volunteersUrl: `${base}/admin/volunteers`,
          coverageUrl: `${base}/admin/coverage`,
        }),
      )

      if (!result.ok) console.error('[digest] send failed for', redactEmails(to.username), redactEmails(result.error))
      return {
        username: to.username,
        sent: result.ok,
        registrations: digest.registrations.length,
        claims: digest.claims.length,
      }
    } catch (error) {
      console.error('[digest] failed for', redactEmails(to.username), redactEmails(error))
      return { username: to.username, sent: false, error: String(error) }
    }
  })

  const sent = results.filter((r) => 'sent' in r && r.sent).length
  const failed = results.filter((r) => 'sent' in r && r.sent === false).length

  const detail = {
    since: since.toISOString(),
    recipients: recipients.length,
    sent,
    failed,
  }

  // The watermark only moves on a run that actually did its job. "Nothing to
  // report" counts — everybody was skipped because nothing happened, so there
  // is nothing for tomorrow to miss.
  const attemptedAny = results.some((r) => 'sent' in r)
  await recordRun(JOB, failed === 0 && (sent > 0 || !attemptedAny), detail)

  const body = {
    ranAt: new Date().toISOString(),
    ...detail,
    results,
  }

  // Answer 500 when nobody could be reached, so the platform's own alerting
  // sees it rather than a run that quietly told no one anything.
  if (failed > 0 && sent === 0) {
    console.error('[digest] run failed:', redactEmails(body))
    return Response.json(body, { status: 500 })
  }

  return Response.json(body)
}
