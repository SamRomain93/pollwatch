import { z } from 'zod'
import type { AvailabilityWindow } from '@/lib/db/schema'

export const MAX_INVITES = 25
export const MAX_WINDOWS = 24
export const INVITE_CONSENT = 'I agree to receive email invitations from this organizer for future poll-watching elections. This is optional and does not authorize text messages or designate me for a shift. I can turn it off in My availability.'
export const qualificationActions = ['train', 'approve', 'decline', 'issue', 'revoke', 'reset'] as const
export const attendanceActions = ['checked_in', 'no_show', 'reopen'] as const
export type QualificationAction = (typeof qualificationActions)[number]
export type AttendanceAction = (typeof attendanceActions)[number]
export type Attendance = 'pending' | 'checked_in' | 'no_show'

type Profile = {
  confirmedEligibility: boolean
  emailConfirmedAt: Date | null
  accountActive: boolean | null
}
export function registrationComplete(person: Pick<Profile, 'confirmedEligibility'>): boolean {
  return person.confirmedEligibility === true
}

type Cycle = {
  trainedAt: Date | null
  approval: 'pending' | 'approved' | 'declined'
  credential: 'pending' | 'issued' | 'revoked'
}
export const INITIAL_CYCLE: Cycle = { trainedAt: null, approval: 'pending', credential: 'pending' }

export function qualificationChange(cycle: Cycle, person: Profile, action: QualificationAction, now: Date): Partial<Cycle> | null {
  const registered = person.accountActive === true && Boolean(person.emailConfirmedAt) && registrationComplete(person)
  switch (action) {
    case 'train': return registered && !cycle.trainedAt ? { trainedAt: now } : null
    case 'approve': return registered && cycle.trainedAt && cycle.approval !== 'approved' ? { approval: 'approved' } : null
    case 'decline': return cycle.approval !== 'declined'
      ? { approval: 'declined', ...(cycle.credential === 'issued' ? { credential: 'revoked' } : {}) } : null
    case 'issue': return registered && cycle.trainedAt && cycle.approval === 'approved' && cycle.credential !== 'issued'
      ? { credential: 'issued' } : null
    case 'revoke': return cycle.credential === 'issued' ? { credential: 'revoked' } : null
    case 'reset': return cycle.approval === 'declined' || cycle.credential === 'revoked'
      ? { approval: 'pending', credential: 'pending' } : null
  }
}

export function inviteEligibility(person: {
  consentAt: Date | null; consentText: string | null; inviteOptIn: boolean; emailSuppressedAt: Date | null
  invitedAt: Date | null; accountActive: boolean | null; existingAccount: boolean; pendingActivation: boolean
}) {
  if (person.emailSuppressedAt) return 'suppressed'
  if (!person.inviteOptIn || !person.consentAt || !person.consentText?.trim()) return 'missing-consent'
  if (person.invitedAt) return 'already-invited'
  if (person.existingAccount) return person.accountActive ? 'sign-in' : 'inactive-account'
  if (person.pendingActivation) return 'activation-pending'
  return 'activate'
}

export function attendanceChange(current: Attendance, action: AttendanceAction, startsAt: Date, now: Date): Attendance | null {
  if (action === 'reopen') return current === 'pending' ? null : 'pending'
  return current === 'pending' && startsAt <= now ? action : null
}

export function parseAvailability(raw: string, election: {
  electionDate: string; earlyVotingStart: string | null; earlyVotingEnd: string | null
}, today: string): { windows: AvailabilityWindow[] } | { error: string } {
  const lines = raw.split(/\r?\n/).filter(line => line.trim())
  if (lines.length > MAX_WINDOWS || raw.length > MAX_WINDOWS * 40) return { error: `Enter up to ${MAX_WINDOWS} time windows.` }
  const schema = z.tuple([z.iso.date(), z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/), z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)])
  const windows: AvailabilityWindow[] = []
  for (const [index, line] of lines.entries()) {
    const parsed = schema.safeParse(line.split(',').map(v => v.trim()))
    if (!parsed.success) return { error: `Window ${index + 1}: enter a valid date and both times.` }
    const [date, start, end] = parsed.data
    const inEarly = election.earlyVotingStart && election.earlyVotingEnd && date >= election.earlyVotingStart && date <= election.earlyVotingEnd
    if (date < today || (date !== election.electionDate && !inEarly)) {
      return { error: `Window ${index + 1}: choose an upcoming voting date for this election.` }
    }
    if (end <= start) return { error: `Window ${index + 1}: the end must be after the start on the same day.` }
    windows.push({ date, start, end })
  }
  windows.sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start))
  if (windows.some((w, i) => i > 0 && windows[i - 1].date === w.date && windows[i - 1].end > w.start)) {
    return { error: 'Time windows on the same date cannot overlap.' }
  }
  return { windows }
}
