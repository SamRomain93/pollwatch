import 'server-only'
import { mapWithConcurrency } from '../concurrency'
import { runtimeTemplate } from '../brand/mail-recipe'
import { emailSetup, sendEmail } from '../notify/email'
import { SetupError } from '../setup/sites'
import type { Notice } from './planner'
import { loadNoticeRecipients } from './storage'

const escape = (text: string) => text.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!)
const scheduleChangeEmail = runtimeTemplate(({ to, notices }: { to: string; notices: Notice[] }, brand) => {
  const lines = notices.flatMap((notice) => {
    const label = notice.status === 'assignment' ? 'Assignment' : 'Waitlist entry'
    return notice.kind === 'closed'
      ? [`${label} canceled: ${notice.before}. Do not report for this shift.`]
      : [`${label} changed. Previously: ${notice.before}.`, `Now: ${notice.after}.`]
  })
  const paragraphs = [
    `An organizer changed the ${brand.term} schedule:`, ...lines,
    'Review your current shifts from your account. A waitlist entry is not an assignment. If you already received designation paperwork, check with the organizer before using it for a changed shift.',
    `For questions or help finding a replacement shift, reply to this email or contact ${brand.email}.`,
  ]
  return { to, subject: `Your ${brand.term} schedule changed`, text: paragraphs.join('\n\n'), html: paragraphs.map((p) => `<p>${escape(p)}</p>`).join('') }
})

const maxRecipients = 100
export const emailReady = () => {
  const mail = emailSetup()
  return mail.ok && mail.provider !== 'console'
}

export function verifyNoticeReadiness(recipients: number) {
  if (recipients > maxRecipients)
    throw new SetupError(`This edit affects more than ${maxRecipients} people. Apply smaller date or location batches, or coordinate the shared site move first.`)
  if (recipients && !emailReady())
    throw new SetupError('Configure live transactional email in Election setup before applying this change. No schedule changes were saved.')
}

export type NoticeOutcome = { accepted: number; failed: number; skipped: number; followUp: string[] }

export async function deliverScheduleNotices(notices: Notice[]): Promise<NoticeOutcome> {
  const grouped = new Map<string, Notice[]>()
  for (const notice of notices) {
    if (!grouped.has(notice.personId)) grouped.set(notice.personId, [])
    grouped.get(notice.personId)!.push(notice)
  }
  const result: NoticeOutcome = { accepted: 0, failed: 0, skipped: 0, followUp: [] }
  if (!grouped.size) return result
  const ids = [...grouped.keys()]
  try {
    if (!emailReady()) throw new Error('Mail configuration changed')
    // Resolve current email and suppression after committing, never from the
    // preview or payload. One individually addressed email per person.
    const recipients = new Map((await loadNoticeRecipients(ids)).map((r) => [r.id, r]))
    const states = await mapWithConcurrency(ids, 12, async (id) => {
      const recipient = recipients.get(id)
      if (!recipient || recipient.emailSuppressedAt) return 'skipped'
      try {
        const sent = await sendEmail(scheduleChangeEmail({ to: recipient.email, notices: grouped.get(id)! }), { maxAttempts: 1 })
        return sent.ok ? 'accepted' : sent.suppressed ? 'skipped' : 'failed'
      } catch { return 'failed' }
    })
    states.forEach((state, i) => {
      result[state]++
      if (state !== 'accepted') result.followUp.push(ids[i])
    })
  } catch {
    result.failed = ids.length
    result.followUp = ids
  }
  return result
}
