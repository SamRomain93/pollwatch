import { safeEqual } from '@/lib/auth/password'
import { checkQueuedConfirmations, retryFailedConfirmations } from '@/lib/notify/confirmations'
import { recordRun } from '@/lib/notify/digest'
import { redactEmails } from '@/lib/redact'

export const maxDuration = 300

/**
 * Check queued confirmations with Campaign Commander, then re-send links that
 * failed in the last 24 hours.
 *
 * Schedule every 10 minutes with `Authorization: Bearer $CRON_SECRET`.
 * Rows from before `confirmation_failed_at` existed are not selected. Each
 * flagged volunteer gets one fresh 7-day link and one email; a success clears
 * the flag. Setting `confirmation_failed_at` (and not `updated_at`) on a
 * specific volunteer is enough for the next run to resend them once.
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

  try {
    // Check delivery of queued confirmations first, so a failed send is
    // retried in this same run.
    const delivery = await checkQueuedConfirmations()
    const retry = await retryFailedConfirmations()
    const summary = { ...retry, delivery }
    const broken = summary.considered > summary.skipped && summary.sent === 0 && summary.failed > 0
    await recordRun('confirmations', !broken, summary)
    if (broken) {
      console.error('[confirmations] run failed:', redactEmails(summary))
      return Response.json(summary, { status: 500 })
    }
    return Response.json(summary)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const safe = message.replace(/postgres(?:ql)?:\/\/\S+/gi, '[redacted]').slice(0, 300)
    console.error('[confirmations] run failed:', redactEmails(safe))
    await recordRun('confirmations', false, { error: safe })
    return Response.json({ ok: false }, { status: 500 })
  }
}
