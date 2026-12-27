import { SIGNUP_POLICY as policy } from './signup-policy'
import { ELECTION_TZ, formatElectionDate, formatElectionTime } from './time'

export type SignupKind = 'early_voting' | 'election_day'
export const ELECTION_DAY_DATE = policy?.electionDate ?? ''
export const EARLY_VOTING_CLOSED_NOTE = 'Early voting sign-ups are closed.'
export const ELECTION_DAY_CLOSED_NOTE = 'Election Day sign-ups are closed.'
export const NEXT_CYCLE_NOTE = 'Join the interest list to hear about future opportunities. This is not registration.'
export const ELECTION_DAY_REOPENED_NOTE = 'Election Day shifts are available to eligible earlier registrants.'
export const ELECTION_DAY_EXISTING_HINT = policy?.registeredBefore
  ? 'Already registered? Sign in to check whether you can still claim a shift.' : ''

function cutoff(value?: string): Date {
  if (!value || !/(Z|[+-]\d\d:\d\d)$/.test(value) || !Number.isFinite(Date.parse(value))) {
    throw new Error('Expected a signup cutoff with a date, time and UTC offset')
  }
  return new Date(value)
}

export function earlyVotingSignupsCloseAt(): Date { return cutoff(policy?.earlyClose) }
export function electionDaySignupsCloseAt(): Date { return cutoff(policy?.dayClose) }
export const ELECTION_DAY_DEADLINE_NOTICE = policy
  ? `Election Day sign-ups close ${formatElectionDate(electionDaySignupsCloseAt())} at ${formatElectionTime(electionDaySignupsCloseAt())} ${ELECTION_TZ}.`
  : ''

export function earlyVotingSignupsClosed(
  start: string | null | undefined,
  end: string | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!policy || !start || !end || start > policy.earlyEnd || end < policy.earlyStart) return false
  return now.getTime() >= earlyVotingSignupsCloseAt().getTime()
}

export function registeredBeforeCutoff(registeredAt: Date | null | undefined): boolean {
  if (!registeredAt || !policy?.registeredBefore) return false
  return registeredAt.getTime() < cutoff(policy.registeredBefore).getTime()
}

export function electionDaySignupsClosed(
  electionDate: string,
  now: Date = new Date(),
  registeredAt?: Date | null,
): boolean {
  if (!policy || electionDate !== ELECTION_DAY_DATE) return false
  return now.getTime() > electionDaySignupsCloseAt().getTime() && !registeredBeforeCutoff(registeredAt)
}

export function newSignupsClosed(
  kind: SignupKind,
  shiftDate: string,
  now: Date = new Date(),
  registeredAt?: Date | null,
): boolean {
  return kind === 'early_voting'
    ? earlyVotingSignupsClosed(shiftDate, shiftDate, now)
    : electionDaySignupsClosed(shiftDate, now, registeredAt)
}

export function signupClosedMessage(kind: SignupKind): string {
  return kind === 'early_voting' ? EARLY_VOTING_CLOSED_NOTE : ELECTION_DAY_CLOSED_NOTE
}
