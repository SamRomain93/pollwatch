import type { EmailMessage } from '@/lib/notify/email'

function escapeHtml(text: string) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

export function buildInviteEmail(base: string, contact: { email: string; firstName: string; election: string }, token?: string): EmailMessage {
  const availability = `${base}/availability`
  const href = token ? `${base}/sign-in/activate?token=${encodeURIComponent(token)}` : availability
  const intro = `You opted in to invitations to poll watch. We are now preparing for ${contact.election}.`
  const notice = 'This invitation is not a shift assignment, approval, or official designation.'
  const setup = token ? 'Create your volunteer login (the link expires in 7 days), then return to My availability to complete your registration and share your availability.'
    : 'Sign in to share your availability and view your status for this election.'
  const optOut = 'You can update your email preference in My availability or reply to ask us to stop sending invitations.'
  return {
    to: contact.email, toName: contact.firstName, subject: 'Poll watcher invitation',
    text: `Hi ${contact.firstName},\n\n${intro}\n\n${setup}\n${href}\n\nMy availability: ${availability}\n\n${notice}\n\n${optOut}`,
    html: `<p>Hi ${escapeHtml(contact.firstName)},</p><p>${escapeHtml(intro)}</p><p>${escapeHtml(setup)}</p><p><a href="${escapeHtml(href)}">${token ? 'Create volunteer login' : 'Open My availability'}</a></p><p>My availability: <a href="${escapeHtml(availability)}">${escapeHtml(availability)}</a></p><p>${notice}</p><p>${optOut}</p>`,
  }
}
