import { describe, expect, it } from 'vitest'
import { attendanceChange, inviteEligibility, parseAvailability, qualificationChange, registrationComplete } from './workflow'

const now = new Date('2026-10-04T12:00:00Z')
const eligible = { confirmedResidentVoter: true, confirmedEligibility: true, emailConfirmedAt: now, accountActive: true, birthdate: '1980-05-01', street: '23 Example St', city: 'Example', state: 'OH', postalCode: '00123' }
const current = { trainedAt: now, approval: 'pending' as const, credential: 'pending' as const }
const invitation = { consentAt: now, consentText: 'Agreed to email invites', inviteOptIn: true, emailSuppressedAt: null, accountActive: null, existingAccount: false, pendingActivation: false, invitedAt: null }

describe('crew workflow', () => {
  it('does not use a general consent receipt as invitation opt-in', () => {
    expect(inviteEligibility({ ...invitation, inviteOptIn: false })).toBe('missing-consent')
    expect(inviteEligibility({ ...invitation, consentText: ' ' })).toBe('missing-consent')
  })
  it('skips suppressed, previously invited, inactive, or already activating volunteers', () => {
    expect(inviteEligibility({ ...invitation, emailSuppressedAt: now })).toBe('suppressed')
    expect(inviteEligibility({ ...invitation, invitedAt: now })).toBe('already-invited')
    expect(inviteEligibility({ ...invitation, existingAccount: true, accountActive: false })).toBe('inactive-account')
    expect(inviteEligibility({ ...invitation, pendingActivation: true })).toBe('activation-pending')
  })
  it('uses activation for a new volunteer and sign-in for an existing active account', () => {
    expect(inviteEligibility(invitation)).toBe('activate')
    expect(inviteEligibility({ ...invitation, existingAccount: true, accountActive: true })).toBe('sign-in')
  })
  it('requires registration, attestation, an active account and training for approval', () => {
    expect(qualificationChange(current, { ...eligible, confirmedEligibility: false }, 'approve', now)).toBeNull()
    expect(qualificationChange({ ...current, trainedAt: null }, eligible, 'approve', now)).toBeNull()
    expect(qualificationChange(current, eligible, 'approve', now)).toEqual({ approval: 'approved' })
  })
  it('qualifies a minimal registration without inventing demographics', () => {
    const minimal = { ...eligible, confirmedResidentVoter: false, birthdate: null, street: null,
      city: null, state: null, postalCode: null }
    expect(registrationComplete(minimal)).toBe(true)
    expect(qualificationChange(current, minimal, 'approve', now)).toEqual({ approval: 'approved' })
    expect(qualificationChange(current, { ...minimal, emailConfirmedAt: null }, 'approve', now)).toBeNull()
    expect(registrationComplete({ ...minimal, confirmedEligibility: false })).toBe(false)
  })
  it('cannot issue credentials before approval and revokes issued credentials on decline', () => {
    expect(qualificationChange(current, eligible, 'issue', now)).toBeNull()
    expect(qualificationChange({ ...current, approval: 'approved', credential: 'issued' }, eligible, 'decline', now)).toEqual({ approval: 'declined', credential: 'revoked' })
  })
  it('allows check-in and no-show only after start, and corrections only through reopening', () => {
    expect(attendanceChange('pending', 'no_show', new Date('2026-10-04T12:01:00Z'), now)).toBeNull()
    expect(attendanceChange('pending', 'no_show', now, now)).toBe('no_show')
    expect(attendanceChange('checked_in', 'no_show', now, now)).toBeNull()
    expect(attendanceChange('no_show', 'reopen', now, now)).toBe('pending')
  })
  it('validates election dates/local time and permits an explicit clear', () => {
    const election = { earlyVotingStart: '2026-10-01', earlyVotingEnd: '2026-10-05', electionDate: '2026-10-10' }
    expect(parseAvailability('2026-10-05,09:00,13:00\n2026-10-04,08:00,12:00', election, '2026-10-04')).toEqual({ windows: [
      { date: '2026-10-04', start: '08:00', end: '12:00' }, { date: '2026-10-05', start: '09:00', end: '13:00' },
    ] })
    for (const input of ['2026-10-06,09:00,13:00', '2026-10-05,13:00,12:00', '2026-10-05,09:00,13:00\n2026-10-05,10:00,15:00', '2026-10-03,09:00,13:00']) {
      expect(parseAvailability(input, election, '2026-10-04')).toHaveProperty('error')
    }
    expect(parseAvailability('', election, '2026-10-04')).toEqual({ windows: [] })
  })
})
