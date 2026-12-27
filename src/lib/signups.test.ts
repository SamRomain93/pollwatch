import { readFileSync } from 'node:fs'

import { describe, expect, it, vi } from 'vitest'

import { easternToUtc } from './time'
import {
  EARLY_VOTING_CLOSED_NOTE,
  ELECTION_DAY_CLOSED_NOTE,
  ELECTION_DAY_DATE,
  ELECTION_DAY_DEADLINE_NOTICE,
  NEXT_CYCLE_NOTE,
  earlyVotingSignupsCloseAt,
  earlyVotingSignupsClosed,
  electionDaySignupsCloseAt,
  electionDaySignupsClosed,
  newSignupsClosed,
} from './signups'

// A fixture spanning the daylight saving transition, never enabled in the demo.
vi.mock('./signup-policy', () => ({ SIGNUP_POLICY: {
  earlyStart: '2026-10-19', earlyEnd: '2026-10-31', electionDate: '2026-11-03',
  earlyClose: '2026-10-05T16:00:00Z', dayClose: '2026-10-20T03:59:00Z', registeredBefore: '2026-10-20T04:00:00Z',
} }))
const COPY = [ELECTION_DAY_DEADLINE_NOTICE, EARLY_VOTING_CLOSED_NOTE, ELECTION_DAY_CLOSED_NOTE, NEXT_CYCLE_NOTE]

describe('signup copy', () => {
  it('reports only the configured cycle and separates interest from registration', () => {
    expect(ELECTION_DAY_DEADLINE_NOTICE).toContain('October 19')
    expect(EARLY_VOTING_CLOSED_NOTE).toContain('closed')
    expect(ELECTION_DAY_CLOSED_NOTE).toContain('closed')
    expect(NEXT_CYCLE_NOTE).toContain('not registration')
    for (const line of COPY) expect(line).not.toMatch(/[—–]/)
  })
})

describe('signup cutoffs in America/New_York', () => {
  it('pins early voting to noon Eastern on Oct 5, 2026 (EDT, UTC-4)', () => {
    // Noon UTC that day is still 8:00 AM in the test zone, so a UTC cutoff would be wrong.
    expect(earlyVotingSignupsCloseAt().toISOString()).toBe('2026-10-05T16:00:00.000Z')
    expect(easternToUtc(2026, 10, 5, 12, 0).toISOString()).toBe('2026-10-05T16:00:00.000Z')
  })

  it('pins Election Day sign-ups to 11:59 PM Eastern on Oct 19, 2026 (still EDT)', () => {
    // 11:59 PM Eastern is 03:59 UTC the next morning, not 04:59 (that would be EST).
    expect(electionDaySignupsCloseAt().toISOString()).toBe('2026-10-20T03:59:00.000Z')
    expect(easternToUtc(2026, 10, 19, 23, 59).toISOString()).toBe('2026-10-20T03:59:00.000Z')
  })

  it('keeps using Eastern time after the clocks fall back', () => {
    // Election Day, Nov 3, 2026, is EST (UTC-5). Noon Eastern is 17:00 UTC.
    // A cutoff helper hardcoded to EDT would put this at 16:00 UTC.
    expect(easternToUtc(2026, 11, 3, 12, 0).toISOString()).toBe('2026-11-03T17:00:00.000Z')
  })

  it('closes early-voting shifts at noon ET on Oct 5 and not a minute before', () => {
    const noon = earlyVotingSignupsCloseAt()
    const before = new Date(noon.getTime() - 60_000)
    expect(newSignupsClosed('early_voting', '2026-10-19', before)).toBe(false)
    expect(newSignupsClosed('early_voting', '2026-10-31', before)).toBe(false)
    expect(newSignupsClosed('early_voting', '2026-10-19', noon)).toBe(true)
    expect(newSignupsClosed('early_voting', '2026-10-25', noon)).toBe(true)
    expect(newSignupsClosed('early_voting', '2026-10-31', noon)).toBe(true)
    // Noon UTC on Oct 5 is 8:00 AM Eastern: still open.
    expect(newSignupsClosed('early_voting', '2026-10-19', new Date('2026-10-05T12:00:00.000Z'))).toBe(
      false,
    )
  })

  it('does not close early voting outside Oct 19-31, 2026', () => {
    const later = new Date('2026-10-15T16:00:00.000Z')
    expect(newSignupsClosed('early_voting', '2026-08-10', later)).toBe(false)
    expect(newSignupsClosed('early_voting', '2026-10-18', later)).toBe(false)
    expect(newSignupsClosed('early_voting', '2026-11-01', later)).toBe(false)
    expect(earlyVotingSignupsClosed('2026-08-08', '2026-08-15', later)).toBe(false)
    expect(earlyVotingSignupsClosed('2026-10-19', '2026-10-31', later)).toBe(true)
    expect(earlyVotingSignupsClosed('2026-10-19', '2026-10-31', new Date('2026-10-05T15:59:00.000Z'))).toBe(
      false,
    )
  })

  it('keeps Election Day open through 11:59 PM ET on Oct 19 and closes after that instant', () => {
    const cutoff = electionDaySignupsCloseAt()
    expect(newSignupsClosed('election_day', ELECTION_DAY_DATE, cutoff)).toBe(false)
    expect(newSignupsClosed('election_day', ELECTION_DAY_DATE, new Date(cutoff.getTime() + 1))).toBe(
      true,
    )
    // 11:59 PM UTC on Oct 19 is 7:59 PM Eastern: still open.
    expect(newSignupsClosed('election_day', ELECTION_DAY_DATE, new Date('2026-10-19T23:59:00.000Z'))).toBe(
      false,
    )
    // Midnight Eastern, the first instant of Tuesday, is closed.
    expect(newSignupsClosed('election_day', ELECTION_DAY_DATE, easternToUtc(2026, 10, 20, 0, 0))).toBe(
      true,
    )
    expect(electionDaySignupsClosed(ELECTION_DAY_DATE, cutoff)).toBe(false)
    expect(electionDaySignupsClosed(ELECTION_DAY_DATE, new Date(cutoff.getTime() + 1))).toBe(true)
  })

  it('does not close any other Election Day', () => {
    const after = easternToUtc(2026, 10, 20, 0, 0)
    expect(newSignupsClosed('election_day', '2026-08-18', after)).toBe(false)
    expect(newSignupsClosed('election_day', '2027-11-02', after)).toBe(false)
    expect(electionDaySignupsClosed('2026-08-18', after)).toBe(false)
  })
})

describe('the cutoff is enforced on the server, and the sign-up page shows it', () => {
  it('refuses new claims and admin assignments in the writing actions', () => {
    const claim = readFileSync(new URL('../app/polling-locations/actions.ts', import.meta.url), 'utf8')
    const assign = readFileSync(new URL('../lib/admin/shifts.ts', import.meta.url), 'utf8')
    expect(claim).toContain('newSignupsClosed')
    expect(assign).toContain('newSignupsClosed')
    // Releasing a shift, and the reminder job, must keep working.
    const reminders = readFileSync(new URL('../app/api/cron/reminders/route.ts', import.meta.url), 'utf8')
    expect(reminders).not.toContain('newSignupsClosed')
    expect(claim).toContain('releaseSlot')
  })

  it('places the deadline notice on the sign-up page', () => {
    const home = readFileSync(new URL('../app/page.tsx', import.meta.url), 'utf8')
    expect(home).toContain('ElectionDayDeadlineNotice')
    expect(home).toContain('!earlyVotingSignupsClosed(election.earlyVotingStart, election.earlyVotingEnd, now)')
    expect(home).toContain('Early voting {brand.term} sign-ups are closed.')
  })
})

describe('Election Day reopened for volunteers registered before Oct 20', () => {
  const after = new Date('2026-10-22T16:00:00.000Z')
  it('lets a pre-Oct-20 registrant pick and keeps everyone newer closed', () => {
    const before = easternToUtc(2026, 10, 19, 23, 59)
    const atCutoff = easternToUtc(2026, 10, 20, 0, 0)
    expect(newSignupsClosed('election_day', ELECTION_DAY_DATE, after, before)).toBe(false)
    expect(electionDaySignupsClosed(ELECTION_DAY_DATE, after, before)).toBe(false)
    expect(newSignupsClosed('election_day', ELECTION_DAY_DATE, after, atCutoff)).toBe(true)
    expect(newSignupsClosed('election_day', ELECTION_DAY_DATE, after, null)).toBe(true)
    expect(newSignupsClosed('election_day', ELECTION_DAY_DATE, after)).toBe(true)
    expect(electionDaySignupsClosed(ELECTION_DAY_DATE, after)).toBe(true)
  })
  it('does not reopen early voting', () => {
    expect(newSignupsClosed('early_voting', '2026-10-25', after, new Date('2026-09-01T00:00:00Z'))).toBe(true)
  })
})
