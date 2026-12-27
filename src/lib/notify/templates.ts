import { runtimeTemplate } from '@/lib/brand/mail-recipe'
import { DEFAULT_BRAND, type BrandProfile } from '@/lib/brand/profile'
import type { EmailMessage } from '@/lib/notify/email'
import { formatElectionDate, formatShiftRange } from '@/lib/time'

function fillCopy(template: string, brand: Readonly<BrandProfile>, firstName = ''): string {
  const tokens = { organization: brand.name, term: brand.term, termPlural: brand.termPlural, firstName }
  return template.replace(/\{\{([a-zA-Z]+)\}\}/g, (raw, token: string) =>
    Object.hasOwn(tokens, token) ? tokens[token as keyof typeof tokens] : raw,
  )
}

function plainCopyHtml(value: string): string {
  return `<p>${escapeHtml(value).replaceAll('\n', '<br>')}</p>`
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function layout(brand: Readonly<BrandProfile>, heading: string, bodyHtml: string): string {
  const contact = `Questions? Reply to this email or write to
        <a href="mailto:${escapeHtml(brand.email)}" style="color:#1c1917">${escapeHtml(brand.email)}</a>.`
  return `<!doctype html>
<html><body style="margin:0;background:#f5f5f4;padding:24px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;color:#1c1917">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
    <table role="presentation" width="100%" style="max-width:560px;background:#ffffff;border:1px solid #e7e5e4;border-radius:12px" cellpadding="0" cellspacing="0">
      <tr><td style="padding:24px 28px;border-bottom:1px solid #e7e5e4">
        <div style="font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#78716c">${escapeHtml(brand.name)}</div>
        <div style="font-size:20px;font-weight:600;margin-top:6px">${escapeHtml(heading)}</div>
      </td></tr>
      <tr><td style="padding:24px 28px;font-size:15px;line-height:1.6">${bodyHtml}</td></tr>
      <tr><td style="padding:18px 28px;border-top:1px solid #e7e5e4;font-size:13px;color:#78716c">
        ${contact}
      </td></tr>
    </table>
  </td></tr></table>
</body></html>`
}

function button(brand: Readonly<BrandProfile>, href: string, label: string): string {
  return `<p style="margin:24px 0"><a href="${escapeHtml(href)}" style="display:inline-block;background:${brand.accent};color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:600">${escapeHtml(label)}</a></p>`
}

export const confirmationEmail = runtimeTemplate((params: {
  to: string
  firstName: string
  activationUrl: string
}, brand): EmailMessage => {
  const { to, firstName, activationUrl } = params
  const introduction = brand.confirmationBody
    ? fillCopy(brand.confirmationBody, brand, firstName)
    : `Thanks for volunteering as a ${brand.term}.`
  const nextStep = 'One more step: choose a username and password so you can sign up for shifts.'
  const aside =
    'If you did not mean to register, you can set this email aside. We will not finish creating your account unless you open the link.'

  return {
    to,
    toName: firstName,
    subject: fillCopy(brand.confirmationSubject, brand) || `Confirm your ${brand.term} registration`,
    html: layout(
      brand,
      'Confirm your registration',
      `<p>Hi ${escapeHtml(firstName)},</p>
       ${plainCopyHtml(`${introduction}${brand.confirmationBody ? '\n\n' : ' '}${nextStep}`)}
       ${button(brand, activationUrl, 'Create my username and password')}
       <p style="color:#78716c;font-size:13px">This link expires in 7 days. If the button does not work, paste this into your browser:<br>
       <span style="word-break:break-all">${escapeHtml(activationUrl)}</span></p>
       <p style="color:#78716c;font-size:13px">${aside}</p>
<p>${escapeHtml(brand.name)}</p>`,
    ),
    text: `Hi ${firstName},

${introduction}${brand.confirmationBody ? '\n\n' : ' '}${nextStep}

${activationUrl}

This link expires in 7 days. ${aside}

${brand.name}
${brand.email}`,
  }
})

/**
 * One note to the organizer when confirmation mail is failing.
 *
 * The caller sends this at most once an hour. It names the volunteer so
 * someone can follow up, and it does not include the activation link.
 */
export const confirmationFailureAlert = runtimeTemplate((params: {
  to: string
  volunteerName: string
  volunteerEmail: string
  providerError: string
  outstanding: number
}, brand): EmailMessage => {
  const error = params.providerError
    .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(/postgres(?:ql)?:\/\/\S+/gi, '[redacted]')
    .slice(0, 500)
  const waiting =
    params.outstanding === 1
      ? '1 confirmation email from the last 24 hours is still waiting to go out.'
      : `${params.outstanding} confirmation emails from the last 24 hours are still waiting to go out.`

  return {
    // Operational alerts can carry volunteer data. A public contact edit does not
    // change the deployment-configured destination.
    to: params.to,
    subject: `A ${brand.term} confirmation email did not send`,
    html: layout(
      brand,
      'Confirmation email did not send',
      `<p>A ${escapeHtml(brand.term)} registration was saved, but the confirmation email did not send.</p>
       <p><strong>${escapeHtml(params.volunteerName)}</strong><br>
       <a href="mailto:${escapeHtml(params.volunteerEmail)}">${escapeHtml(params.volunteerEmail)}</a></p>
       <p>What the mail provider said: ${escapeHtml(error)}</p>
       <p>If scheduled, the site retries for up to 24 hours. The volunteer can write to <a href="mailto:${escapeHtml(brand.email)}">${escapeHtml(brand.email)}</a> if it has not arrived in an hour.</p>
       <p>${escapeHtml(waiting)}</p>
<p>${escapeHtml(brand.name)}</p>`,
    ),
    text: `A ${brand.term} registration was saved, but the confirmation email did not send.

Volunteer: ${params.volunteerName}
Email: ${params.volunteerEmail}

What the mail provider said: ${error}

If scheduled, the site retries for up to 24 hours. The volunteer can write to ${brand.email} if it has not arrived in an hour.

${waiting}

${brand.name}`,
  }
})

export const reminderEmail = runtimeTemplate((params: {
  to: string
  firstName: string
  daysUntil: number
  electionName: string
  slot: string
  slotLabel: string
  locationName: string
  locationAddress: string
  startsAt: Date
  endsAt: Date
  myShiftsUrl: string
}, brand): EmailMessage => {
  const { to, firstName, daysUntil, electionName, slot, slotLabel, locationName, locationAddress } =
    params
  const when = formatElectionDate(params.startsAt)
  const range = formatShiftRange(params.startsAt, params.endsAt)
  const lede = daysUntil === 1 ? 'Your shift is tomorrow' : `Your shift is in ${daysUntil} days`
  const isBackup = slot === 'backup'
  const role = !isBackup && slotLabel.toLowerCase() === DEFAULT_BRAND.term
    ? brand.term.charAt(0).toUpperCase() + brand.term.slice(1)
    : slotLabel
  const custom = brand.reminderBody ? fillCopy(brand.reminderBody, brand, firstName) : ''
  const subject = fillCopy(brand.reminderSubject, brand) || lede

  // A backup is a substitute, not a second scheduled observer.
  const opening = isBackup
    ? 'You are the <strong>backup</strong> for this shift. Do not attend unless the coordinator calls you in and confirms your designation.'
    : ''
  const openingText = isBackup
    ? 'You are the BACKUP for this shift. Do not attend unless the coordinator calls you in and confirms your designation.'
    : custom || `This is a reminder of your ${brand.term} shift.`

  const bring = 'Before traveling, confirm your designation, required identification and check-in procedure with your coordinator.'

  return {
    to,
    toName: firstName,
    subject: `${isBackup ? '[Backup] ' : ''}${subject}: ${when}, ${range}`,
    html: layout(
      brand,
      lede,
      `<p>Hi ${escapeHtml(firstName)},</p>
       ${isBackup ? `<p>${opening}</p>` : plainCopyHtml(openingText)}
       ${custom && isBackup ? plainCopyHtml(custom) : ''}
       <table role="presentation" cellpadding="0" cellspacing="0" style="margin:18px 0;font-size:15px">
         <tr><td style="padding:4px 16px 4px 0;color:#78716c">When</td><td style="padding:4px 0"><strong>${escapeHtml(when)}</strong><br>${escapeHtml(range)}</td></tr>
         <tr><td style="padding:4px 16px 4px 0;color:#78716c">Where</td><td style="padding:4px 0"><strong>${escapeHtml(locationName)}</strong><br>${escapeHtml(locationAddress)}</td></tr>
         <tr><td style="padding:4px 16px 4px 0;color:#78716c">Role</td><td style="padding:4px 0">${escapeHtml(role)}</td></tr>
         <tr><td style="padding:4px 16px 4px 0;color:#78716c">Election</td><td style="padding:4px 0">${escapeHtml(electionName)}</td></tr>
       </table>
       <p>${escapeHtml(bring)}</p>
       ${button(brand, params.myShiftsUrl, 'View my shifts')}
       <p style="color:#78716c;font-size:13px">If you can no longer make this shift, please cancel it on the site as early as you can so someone else can take it.</p>`,
    ),
    text: `Hi ${firstName},

${openingText}${custom && isBackup ? `\n\n${custom}` : ''}

When:  ${when}, ${range}
Where: ${locationName}, ${locationAddress}
Role:  ${role}
For:   ${electionName}

${bring}

View or cancel your shifts: ${params.myShiftsUrl}

${brand.name}
${brand.email}`,
  }
})

export function reminderSms(params: {
  daysUntil: number
  backup: boolean
  locationName: string
  startsAt: Date
  endsAt: Date
}, brand: Pick<BrandProfile, 'name' | 'email' | 'phone' | 'term'> = DEFAULT_BRAND): string {
  const when = formatElectionDate(params.startsAt)
  const range = formatShiftRange(params.startsAt, params.endsAt)
  const lede = params.daysUntil === 1 ? 'TOMORROW' : `In ${params.daysUntil} days`
  const role = params.backup ? `BACKUP ${brand.term}` : brand.term
  const backup = params.backup ? ' Do not attend unless the coordinator calls you in and confirms your designation.' : ''
  return `${brand.name}: ${lede} — ${role} shift at ${params.locationName}, ${when} ${range}.${backup} Questions: ${brand.email}${brand.phone ? ` or ${brand.phone}` : ''}.`
}

export const passwordResetEmail = runtimeTemplate((params: {
  to: string
  firstName: string
  username: string
  resetUrl: string
}, brand): EmailMessage => {
  const { to, firstName, username, resetUrl } = params

  return {
    to,
    toName: firstName,
    subject: `Reset your ${brand.term} password`,
    html: layout(
      brand,
      'Reset your password',
      `<p>Hi ${escapeHtml(firstName)},</p>
       <p>Your username is <strong>${escapeHtml(username)}</strong>. Use the button below to choose a new password.</p>
       ${button(brand, resetUrl, 'Choose a new password')}
       <p style="color:#78716c;font-size:13px">This link works once and expires in 2 hours. If the button does not work, paste this into your browser:<br>
       <span style="word-break:break-all">${escapeHtml(resetUrl)}</span></p>
       <p style="color:#78716c;font-size:13px">If you did not ask to reset your password, you can ignore this email — your current password still works and nothing has changed.</p>`,
    ),
    text: `Hi ${firstName},

Your username is ${username}. Use this link to choose a new password:

${resetUrl}

This link works once and expires in 2 hours.

If you did not ask to reset your password, you can ignore this email — your current password still works and nothing has changed.

${brand.name}
${brand.email}`,
  }
})

/**
 * Sent when someone asks to reset a password for a registration that never
 * completed activation. A reset link would be meaningless — there is no
 * password yet — so they get the activation link instead.
 */
export const resendActivationEmail = runtimeTemplate((params: {
  to: string
  firstName: string
  activationUrl: string
}, brand): EmailMessage => {
  const { to, firstName, activationUrl } = params

  return {
    to,
    toName: firstName,
    subject: `Finish setting up your ${brand.term} account`,
    html: layout(
      brand,
      'Finish setting up your account',
      `<p>Hi ${escapeHtml(firstName)},</p>
       <p>You are registered as a ${escapeHtml(brand.term)}, but you never chose a username and password — so there is nothing to reset yet. This link picks up where you left off.</p>
       ${button(brand, activationUrl, 'Create my username and password')}
       <p style="color:#78716c;font-size:13px">This link expires in 7 days. If the button does not work, paste this into your browser:<br>
       <span style="word-break:break-all">${escapeHtml(activationUrl)}</span></p>`,
    ),
    text: `Hi ${firstName},

You are registered as a ${brand.term}, but you never chose a username and password — so there is nothing to reset yet. This link picks up where you left off:

${activationUrl}

This link expires in 7 days.

${brand.name}
${brand.email}`,
  }
})

// Kept as a local literal rather than imported from capabilities.ts: this module
// is dynamic-imported by the invite CLI under bare tsx, and must not pull in the
// database schema that capabilities.ts derives its roles from.
const ROLE_DESCRIPTION: Record<string, string> = {
  owner: 'full access, including the wording on the site',
  super: 'everything except editing the wording on the site',
  captain: 'volunteers and shifts in your assigned areas only',
}

export const adminInviteEmail = runtimeTemplate((params: {
  to: string
  username: string
  role: string
  setPasswordUrl: string
}, brand): EmailMessage => {
  const { to, username, role, setPasswordUrl } = params
  const description = ROLE_DESCRIPTION[role] ?? role

  return {
    to,
    subject: `You have been given an admin account for ${brand.name}`,
    html: layout(
      brand,
      'Set your admin password',
      `<p>An administrator account has been created for you on the ${escapeHtml(brand.term)} sign-up site.</p>
       <table role="presentation" cellpadding="0" cellspacing="0" style="margin:18px 0;font-size:15px">
         <tr><td style="padding:4px 16px 4px 0;color:#78716c">Username</td><td style="padding:4px 0"><strong>${escapeHtml(username)}</strong></td></tr>
         <tr><td style="padding:4px 16px 4px 0;color:#78716c">Access</td><td style="padding:4px 0">${escapeHtml(description)}</td></tr>
       </table>
       <p>Choose your own password to finish — nobody else knows it or can look it up.</p>
       ${button(brand, setPasswordUrl, 'Set my password')}
       <p style="color:#78716c;font-size:13px">This link expires in 7 days and works once. If the button does not work, paste this into your browser:<br>
       <span style="word-break:break-all">${escapeHtml(setPasswordUrl)}</span></p>
       <p style="color:#78716c;font-size:13px">This account can see volunteers' contact details, dates of birth and home addresses. Please use a password you do not use anywhere else.</p>`,
    ),
    text: `An administrator account has been created for you on the ${brand.term} sign-up site.

Username: ${username}
Access:   ${description}

Choose your own password to finish — nobody else knows it or can look it up:

${setPasswordUrl}

This link expires in 7 days and works once.

This account can see volunteers' contact details, dates of birth and home addresses. Please use a password you do not use anywhere else.

${brand.name}
${brand.email}`,
  }
})

export const shiftReleasedEmail = runtimeTemplate((params: {
  to: string
  name: string
  locationName: string
  date: string
  time: string
  releasedBy: string
  contactUrl: string
}, brand): EmailMessage => {
  const { to, name, locationName, date, time, releasedBy, contactUrl } = params

  // Sent because releasing an assignment deletes it outright and cascades its
  // reminder rows. Without this the volunteer simply stops hearing about a shift
  // they still believe they are covering, and finds out on the day.
  return {
    to,
    subject: `Your ${brand.term} shift on ${date} was cancelled`,
    html: layout(
      brand,
      'A shift was taken off your schedule',
      `<p>Hello ${escapeHtml(name)},</p>
       <p>A shift you had signed up for has been cancelled by ${escapeHtml(releasedBy)} at ${escapeHtml(brand.name)}.</p>
       <table role="presentation" cellpadding="0" cellspacing="0" style="margin:18px 0;font-size:15px">
         <tr><td style="padding:4px 16px 4px 0;color:#78716c">Where</td><td style="padding:4px 0"><strong>${escapeHtml(locationName)}</strong></td></tr>
         <tr><td style="padding:4px 16px 4px 0;color:#78716c">When</td><td style="padding:4px 0">${escapeHtml(date)}, ${escapeHtml(time)}</td></tr>
       </table>
       <p>This is often a scheduling change rather than anything you did — but if it is unexpected, please get in touch and we will sort it out.</p>
       ${button(brand, contactUrl, 'Contact us')}
       <p style="color:#78716c;font-size:13px">You will no longer get reminders for this shift. You are welcome to sign up for another one at any time.</p>`,
    ),
    text: `Hello ${name},

A shift you had signed up for has been cancelled by ${releasedBy} at ${brand.name}.

Where: ${locationName}
When:  ${date}, ${time}

This is often a scheduling change rather than anything you did — but if it is
unexpected, please get in touch and we will sort it out: ${contactUrl}

You will no longer get reminders for this shift. You are welcome to sign up for
another one at any time.
`,
  }
})

type ReplacementDetails = {
  to: string
  name: string
  locationName: string
  date: string
  time: string
  myShiftsUrl: string
}

export const waitlistAssignmentEmail = runtimeTemplate((params: ReplacementDetails & { slot: 'primary' | 'backup' }, brand): EmailMessage => {
  const { to, name, locationName, date, time, myShiftsUrl, slot } = params
  const role = slot === 'primary' ? brand.term : 'backup'
  const subject = `You have been assigned a shift from the waitlist for ${date}`
  const instructions = slot === 'primary'
    ? 'Confirm your designation, required identification and check-in procedure with your coordinator before traveling.'
    : 'You are scheduled as a substitute. Do not attend unless your coordinator calls you in.'
  const body = `Hello ${name},\n\nYou moved off the waitlist. Your role at ${locationName} is ${role}.\n${date}, ${time}.\n\n${instructions}\n\nIf you cannot make it, cancel in My shifts.`
  return {
    to, subject, text: `${body}\n${myShiftsUrl}`,
    html: layout(brand, subject, plainCopyHtml(body) + button(brand, myShiftsUrl, 'View my shifts')),
  }
})

export const promotedToPollWatcherEmail = runtimeTemplate((params: ReplacementDetails, brand): EmailMessage => {
  const { to, name, locationName, date, time, myShiftsUrl } = params

  // Sent because being moved from substitute to the person responsible for a
  // polling room is not something to discover from a reminder three days later —
  // or worse, not at all, having been told to stay home unless called in.
  return {
    to,
    subject: `You are now the ${brand.term} for ${date}`,
    html: layout(
      brand,
      `You are now the ${brand.term}`,
      `<p>Hello ${escapeHtml(name)},</p>
       <p>You signed up as the <strong>backup</strong> for this shift. The ${escapeHtml(brand.term)} has had to give it up, so the shift is now yours.</p>
       <table role="presentation" cellpadding="0" cellspacing="0" style="margin:18px 0;font-size:15px">
         <tr><td style="padding:4px 16px 4px 0;color:#78716c">Where</td><td style="padding:4px 0"><strong>${escapeHtml(locationName)}</strong></td></tr>
         <tr><td style="padding:4px 16px 4px 0;color:#78716c">When</td><td style="padding:4px 0">${escapeHtml(date)}, ${escapeHtml(time)}</td></tr>
       </table>
<p><strong>You are now the scheduled observer.</strong> Confirm your designation, required identification and check-in procedure with your coordinator before traveling.</p>
       ${button(brand, myShiftsUrl, 'View my shifts')}
       <p style="color:#78716c;font-size:13px">If you cannot make it, please release the shift now so somebody else can take it.</p>`,
    ),
    text: `Hello ${name},

You signed up as the BACKUP for this shift. The ${brand.term} has had to give it
up, so the shift is now yours.

Where: ${locationName}
When:  ${date}, ${time}

You are now the scheduled observer. Confirm your designation, required identification and check-in procedure with your coordinator before traveling.

${myShiftsUrl}

If you cannot make it, please release the shift now so somebody else can take it.
`,
  }
})

export const dailyDigestEmail = runtimeTemplate((params: {
  to: string
  areaLabel: string
  registrations: Array<{
    name: string
    city: string
    precinct: string | null
    email: string
    phone: string
    servedBefore: boolean | null
  }>
  claims: Array<{
    volunteerName: string
    locationName: string
    city: string
    date: string
    time: string
    slot: string
    released: boolean
  }>
  openSlots: number
  totalSlots: number
  sinceLabel: string
  volunteersUrl: string
  coverageUrl: string
}, brand): EmailMessage => {
  const {
    to, areaLabel, registrations, claims,
    openSlots, totalSlots, sinceLabel, volunteersUrl, coverageUrl,
  } = params

  const filled = totalSlots - openSlots
  const pct = totalSlots > 0 ? Math.round((filled / totalSlots) * 100) : 0

  const experience = (v: boolean | null) =>
    v === null ? 'not asked' : v ? 'has done it before' : 'first time'

  const regRows = registrations
    .map(
      (r) => `<tr>
        <td style="padding:6px 14px 6px 0;border-top:1px solid #e7e5e4"><strong>${escapeHtml(r.name)}</strong><br>
          <span style="color:#78716c;font-size:13px">${escapeHtml(r.city)}${r.precinct ? ` · precinct ${escapeHtml(r.precinct)}` : ''} · ${escapeHtml(experience(r.servedBefore))}</span></td>
        <td style="padding:6px 0;border-top:1px solid #e7e5e4;font-size:13px">
          <a href="tel:${escapeHtml(r.phone)}">${escapeHtml(r.phone)}</a><br>
          <a href="mailto:${escapeHtml(r.email)}">${escapeHtml(r.email)}</a></td>
      </tr>`,
    )
    .join('')

  const claimRows = claims
    .map(
      (c) => `<tr>
        <td style="padding:6px 14px 6px 0;border-top:1px solid #e7e5e4">${c.released ? `<s>${escapeHtml(c.volunteerName)}</s>` : escapeHtml(c.volunteerName)}</td>
        <td style="padding:6px 0;border-top:1px solid #e7e5e4;font-size:13px;color:#78716c">
          ${escapeHtml(c.locationName)}, ${escapeHtml(c.city)}<br>${escapeHtml(c.date)} · ${escapeHtml(c.time)} · ${escapeHtml(c.slot)}${c.released ? ' · <strong>released since</strong>' : ''}</td>
      </tr>`,
    )
    .join('')

  const nothing = registrations.length === 0 && claims.length === 0

  return {
    to,
    subject: nothing
      ? `${brand.term.charAt(0).toUpperCase() + brand.term.slice(1)} digest — nothing new (${areaLabel})`
      : `${brand.term.charAt(0).toUpperCase() + brand.term.slice(1)} digest — ${registrations.length} new, ${claims.length} shift${claims.length === 1 ? '' : 's'} taken`,
    html: layout(
      brand,
      'Yesterday in brief',
      `<p style="color:#78716c;font-size:13px;margin-top:0">${escapeHtml(areaLabel)} · since ${escapeHtml(sinceLabel)}</p>
       ${
         nothing
           ? '<p>No new registrations and no shifts taken. Nothing needing your attention.</p>'
           : ''
       }
       ${
         registrations.length > 0
           ? `<h3 style="font-size:15px;margin:22px 0 6px">${registrations.length} new volunteer${registrations.length === 1 ? '' : 's'}</h3>
              <p style="color:#78716c;font-size:13px;margin:0 0 8px">A call while they still remember signing up is the one that works.</p>
              <table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;font-size:14px">${regRows}</table>`
           : ''
       }
       ${
         claims.length > 0
           ? `<h3 style="font-size:15px;margin:22px 0 6px">${claims.length} shift${claims.length === 1 ? '' : 's'} taken</h3>
              <table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;font-size:14px">${claimRows}</table>`
           : ''
       }
       <h3 style="font-size:15px;margin:22px 0 6px">Where coverage stands</h3>
       <p style="margin:0">${filled.toLocaleString()} of ${totalSlots.toLocaleString()} slots filled (${pct}%) — <strong>${openSlots.toLocaleString()} still open</strong>.</p>
       <div style="margin-top:18px">${button(brand, coverageUrl, 'Open coverage')}</div>
       <p style="color:#78716c;font-size:13px;border-top:1px solid #e7e5e4;margin-top:22px;padding-top:14px">
         One of these a day, covering ${escapeHtml(areaLabel.toLowerCase())}. Too much or too little? Reply and say so.
       </p>`,
    ),
    text: `Yesterday in brief — ${areaLabel}, since ${sinceLabel}

${nothing ? 'No new registrations and no shifts taken. Nothing needing your attention.\n' : ''}${
      registrations.length > 0
        ? `${registrations.length} NEW VOLUNTEER${registrations.length === 1 ? '' : 'S'}
A call while they still remember signing up is the one that works.

${registrations
  .map(
    (r) =>
      `  ${r.name} — ${r.city}${r.precinct ? ` (precinct ${r.precinct})` : ''}, ${experience(r.servedBefore)}\n    ${r.phone}  ${r.email}`,
  )
  .join('\n')}
`
        : ''
    }${
      claims.length > 0
        ? `
${claims.length} SHIFT${claims.length === 1 ? '' : 'S'} TAKEN

${claims.map((c) => `  ${c.released ? '[released since] ' : ''}${c.volunteerName} — ${c.locationName}, ${c.city}\n    ${c.date} · ${c.time} · ${c.slot}`).join('\n')}
`
        : ''
    }
WHERE COVERAGE STANDS
${filled.toLocaleString()} of ${totalSlots.toLocaleString()} slots filled (${pct}%) — ${openSlots.toLocaleString()} still open.

${coverageUrl}
${volunteersUrl}

One of these a day, covering ${areaLabel.toLowerCase()}. Too much or too little?
Reply and say so.
`,
  }
})
