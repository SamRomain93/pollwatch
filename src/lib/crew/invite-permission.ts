import { INVITE_CONSENT } from './workflow'

// Reserved server metadata in the existing JSON column. Policy question IDs
// are lowercase, so they cannot write these keys, even via a crafted form.
const keys = ['crewEmailImportAt', 'crewEmailImportText', 'crewEmailImportAddress',
  'crewEmailInviteAt', 'crewEmailInviteText', 'crewEmailInviteAddress', 'crewEmailInviteOptedOutAt'] as const

export function invitationMetadata(answers: Record<string, string>) {
  return Object.fromEntries(keys.filter(key => Object.hasOwn(answers, key)).map(key => [key, answers[key]]))
}

export function importedInvitation(email: string, at: string, text: string): Record<string, string> {
  return { crewEmailImportAddress: email, crewEmailImportAt: at, crewEmailImportText: text }
}

export function invitationPreference(answers: Record<string, string>, email: string, enabled: boolean, now: Date) {
  const next = { ...answers }
  if (enabled) {
    next.crewEmailInviteAt = now.toISOString()
    next.crewEmailInviteText = INVITE_CONSENT
    next.crewEmailInviteAddress = email.trim().toLowerCase()
    delete next.crewEmailInviteOptedOutAt
  } else {
    next.crewEmailInviteOptedOutAt = now.toISOString()
  }
  return next
}

export function invitationReceipt({ answers, email, invitationStopped }: {
  answers: Record<string, string>; email: string; invitationStopped?: boolean
}) {
  const address = email.trim().toLowerCase()
  const self = answers.crewEmailInviteAddress === address
  const imported = answers.crewEmailImportAddress === address
  const at = new Date((self ? answers.crewEmailInviteAt : imported ? answers.crewEmailImportAt : '') || '')
  return {
    consentAt: Number.isFinite(at.getTime()) ? at : null,
    consentText: (self ? answers.crewEmailInviteText : imported ? answers.crewEmailImportText : null) ?? null,
    inviteOptIn: (self || imported) && !invitationStopped && !answers.crewEmailInviteOptedOutAt,
  }
}