import { safeEqual } from '@/lib/auth/password'
import { buildBackup } from '@/lib/backup'
import { db } from '@/lib/db'
import { getBrand } from '@/lib/brand'
import { sendEmail } from '@/lib/notify/email'
import { redactEmails } from '@/lib/redact'

export const maxDuration = 120

/**
 * Optional confidential CSV export to BACKUP_EMAIL. It is not a full database backup.
 * Do not schedule unless explicitly approved for the data and mailbox involved.
 * The attachments contain volunteers' dates of birth and home addresses, so
 * BACKUP_EMAIL is read from configuration only — never from a request — and
 * nothing is sent if it is unset.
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

  const to = process.env.BACKUP_EMAIL
  if (!to) {
    return Response.json(
      { ok: false, error: 'BACKUP_EMAIL is not set; no backup was sent.' },
      { status: 500 },
    )
  }

  const { files, counts } = await buildBackup(db)

  // Nothing to protect yet — do not mail an empty file every week.
  if (counts.volunteers === 0) {
    return Response.json({ ok: true, skipped: 'no volunteers registered yet', counts })
  }

  const stamp = new Date().toISOString().slice(0, 10)
  const summary = `${counts.volunteers} volunteers · ${counts.assignments} shift sign-ups · ${counts.accounts} accounts`

  const result = await sendEmail({
    to,
    subject: `PollWatcher backup — ${stamp} (${counts.volunteers} volunteers)`,
    text: `Weekly backup of the poll watcher volunteer data.

${summary}

Attached:
${files.map((f) => `  ${f.name}`).join('\n')}

These files contain volunteers' contact details, dates of birth and home
addresses. Keep them where you would keep the roster itself.

Passwords are not included — they exist only as one-way hashes, and an account
is recovered with a password reset rather than from a backup.

These reports cannot restore your schedule. Keep a separate database backup.

${(await getBrand()).name}`,
    html: `<p>Weekly backup of the poll watcher volunteer data.</p>
<p><strong>${summary}</strong></p>
<p>Attached: ${files.map((f) => f.name).join(', ')}</p>
<p style="color:#78716c;font-size:13px">These files contain volunteers' contact details, dates of birth and home addresses. Keep them where you would keep the roster itself. Passwords are not included — they exist only as one-way hashes. These reports cannot restore your schedule. Keep a separate database backup.</p>`,
    attachments: files,
  })

  if (!result.ok) {
    console.error('[backup] failed to send:', redactEmails(result.error))
    return Response.json(
      { ok: false, error: result.error, counts },
      { status: 500 },
    )
  }

  return Response.json({
    ok: true,
    sentTo: to,
    counts,
    files: files.map((f) => f.name),
  })
}
