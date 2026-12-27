import 'server-only'
import { EXAMPLE_CONTACT, ORG } from '@/lib/config'
import { isMailbox } from './email'

// A branding edit or a change of reply address must not redirect volunteer data.
// Older installations opted into detailed alerts via their deployment contact.
export function confirmationAlertDestination() {
  const dedicated = process.env.CONFIRMATION_ALERT_EMAIL?.trim()
  const legacy = ORG.email.toLowerCase() === EXAMPLE_CONTACT ? undefined : ORG.email
  const trusted = dedicated || legacy
  const to = trusted || process.env.EMAIL_REPLY_TO?.trim() || process.env.EMAIL_FROM?.trim()
  if (!to || !isMailbox(to) || to.toLowerCase() === EXAMPLE_CONTACT) return null
  return { to, detailed: Boolean(trusted) }
}
