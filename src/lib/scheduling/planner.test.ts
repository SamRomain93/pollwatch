import { describe, expect, it } from 'vitest'
import type { Election, Location } from '../db/schema'
import { easternDateTimeToUtc } from '../time'
import { planSchedule, type Snapshot } from './planner'

const now = new Date('2030-01-01T00:00Z')
const election = {
  id: 'e1', name: 'Example election', kind: 'special', slug: 'old', electionDate: '2030-06-04',
  earlyVotingStart: '2030-05-31', earlyVotingEnd: '2030-06-03', isActive: true, shiftSignupsOpen: true,
  earlyVotingShifts: [{ start: '08:00', end: '12:00' }], electionDayShifts: [{ start: '08:00', end: '12:00' }],
  designationDeadlineEarlyVoting: new Date('2030-05-29T19:00Z'), designationDeadlineElectionDay: null,
  signupsClosedNote: null,
} as Election
const site = (id: string, kind: Location['kind']): Snapshot['sites'][number] => ({
  id, kind, slug: id, name: 'Center', street: 'First Ave', city: 'Town', state: 'AA', postalCode: '00123',
  latitude: null, longitude: null, precincts: [],
})
const slot = (id: string, shiftDate: string, locationId = 'early'): Snapshot['shifts'][number] => ({
  id, electionId: election.id, shiftDate, locationId, sortOrder: 0, startsAt: easternDateTimeToUtc(shiftDate, '08:00'),
  endsAt: easternDateTimeToUtc(shiftDate, '12:00'), primaryCapacity: 3, backupCapacity: 2,
  electionName: election.name,
})
const snapshot: Snapshot = {
  election, slugTaken: false, sites: [site('early', 'early_voting'), site('day', 'election_day'), site('reused', 'early_voting')],
  shifts: [slot('s1', '2030-05-31'), slot('s2', '2030-06-01'), slot('s3', '2030-06-03'), slot('s4', '2030-06-04', 'day')],
  assignments: [{ id: 'a1', shiftId: 's1', personId: 'p1', slot: 'primary', attendance: 'pending' }],
  queue: [{ id: 'q1', shiftId: 's3', personId: 'p2' }],
}
const hours = {
  op: 'windows', electionId: 'e1', kind: 'early_voting', locationId: null, from: '2030-05-31', through: '2030-06-03',
  skipWeekends: true, holidays: ['2030-06-03'], mode: 'replace',
  windows: [{ start: '09:15', end: '12:00', primaryCapacity: 2, backupCapacity: 0 }],
} as const
const opts = { now }

describe('schedule planner', () => {
  it('retimes assigned windows without changing IDs; closes excluded dates with explicit queue notices', () => {
    const plan = planSchedule(snapshot, { ...hours, holidays: [...hours.holidays], windows: [...hours.windows] }, opts)
    expect(plan.updates).toMatchObject([{ id: 's1', next: { startsAt: easternDateTimeToUtc('2030-05-31', '09:15'), primaryCapacity: 2, backupCapacity: 0 } }])
    expect(plan.deletes.map((s) => s.id)).toEqual(['s2', 's3'])
    expect(plan.notices.map((n) => [n.personId, n.kind, n.status])).toEqual([
      ['p1', 'changed', 'assignment'], ['p2', 'closed', 'waitlist'],
    ])
    expect(JSON.stringify(plan.review)).not.toMatch(/p1|p2|a1|q1/)
  })

  it('adds an existing site to one date without touching other sites', () => {
    const draft = { ...hours, locationId: 'reused', through: hours.from, holidays: [], windows: [...hours.windows] }
    const plan = planSchedule(snapshot, draft, opts)
    expect(plan.adds).toMatchObject([{ locationId: 'reused', shiftDate: hours.from }])
    expect(plan.deletes).toEqual([])
    expect(plan.notices).toEqual([])
  })

  it('relocates assignments and waitlist entries together without allowing overlapping site windows', () => {
    const draft = { ...hours, locationId: 'early', through: hours.from, holidays: [], mode: 'relocate' as const, newLocationId: 'reused' }
    const destination = { ...site('reused', 'early_voting'), name: 'Other hall' }
    const queue = [...snapshot.queue, { id: 'q2', personId: 'p3', shiftId: 's1' }]
    const base = { ...snapshot, queue, sites: [...snapshot.sites.slice(0, 2), destination] }
    const plan = planSchedule(base, draft, opts)
    expect(plan.updates).toMatchObject([{ id: 's1', next: { locationId: 'reused' } }])
    expect(plan.notices).toMatchObject([
      { personId: 'p1', status: 'assignment', after: expect.stringContaining('Other hall') },
      { personId: 'p3', status: 'waitlist', after: expect.stringContaining('Other hall') },
    ])
    expect(plan.deletes).toEqual([])
    expect(() => planSchedule({ ...base, shifts: [...snapshot.shifts, slot('collision', hours.from, 'reused')] }, draft, opts)).toThrow(/overlap/i)
  })

  it('blocks reduction below live seats but does not count a no show', () => {
    const draft = { ...hours, through: hours.from, holidays: [], mode: 'resize' as const, primaryCapacity: 1, backupCapacity: 0 }
    const second = { ...snapshot.assignments[0], id: 'a2', personId: 'p2' }
    expect(() => planSchedule({ ...snapshot, assignments: [...snapshot.assignments, second] }, draft, opts)).toThrow(/occupied/i)
    const plan = planSchedule({ ...snapshot, assignments: [...snapshot.assignments, { ...second, attendance: 'no_show' }] }, draft, opts)
    expect(plan.updates).toMatchObject([{ id: 's1', next: { primaryCapacity: 1, backupCapacity: 0 } }])
    expect(plan.notices).toEqual([])
  })

  it('does not remove shifts with attendance or rewrite started windows', () => {
    const draft = { ...hours, through: hours.from, holidays: [], mode: 'close' as const }
    expect(() => planSchedule({ ...snapshot, assignments: [{ ...snapshot.assignments[0], attendance: 'no_show' }] }, draft, opts)).toThrow(/attendance/i)
    expect(() => planSchedule(snapshot, draft, { now: new Date('2030-06-01') })).toThrow(/started|past/i)
    const plan = planSchedule(snapshot, draft, opts)
    expect(plan.notices).toMatchObject([{ kind: 'closed', status: 'assignment' }])
  })

  it('clones local windows and capacities to new dates with gaps, no people and closed enrollment', () => {
    const plan = planSchedule(snapshot, {
      op: 'clone', electionId: election.id, slug: 'new', name: 'New election', electionDate: '2031-11-09',
      earlyVotingStart: '2031-11-05', earlyDeadline: null, dayDeadline: '2031-11-08T17:00',
    }, opts)
    expect(plan.electionCreate).toMatchObject({ slug: 'new', shiftSignupsOpen: false, earlyVotingStart: '2031-11-05', earlyVotingEnd: '2031-11-08', designationDeadlineEarlyVoting: null })
    expect(plan.adds.map((s) => [s.shiftDate, s.locationId, s.primaryCapacity, s.startsAt])).toEqual([
      ['2031-11-05', 'early', 3, easternDateTimeToUtc('2031-11-05', '08:00')],
      ['2031-11-06', 'early', 3, easternDateTimeToUtc('2031-11-06', '08:00')],
      ['2031-11-08', 'early', 3, easternDateTimeToUtc('2031-11-08', '08:00')],
      ['2031-11-09', 'day', 3, easternDateTimeToUtc('2031-11-09', '08:00')],
    ])
    expect(plan.notices).toEqual([])
    expect(plan.updates).toEqual([])
    expect(plan.deletes).toEqual([])
  })

  it('notifies across elections for a shared site address change without changing historical shift IDs', () => {
    const other = { ...slot('another', '2030-11-01'), electionId: 'e2', electionName: 'Another election' }
    const old = slot('past', '2029-11-01')
    const base = { ...snapshot, election: null, shifts: [...snapshot.shifts, other, old], assignments: [
      ...snapshot.assignments, { ...snapshot.assignments[0], id: 'a3', shiftId: 'another', personId: 'p3' },
      { ...snapshot.assignments[0], id: 'a4', shiftId: 'past', attendance: 'checked_in' as const },
    ] }
    const plan = planSchedule(base, { op: 'site', locationId: 'early', name: 'Center', street: 'Second Ave', city: 'Town', state: 'AA', postalCode: '00123', precincts: [], latitude: 12, longitude: -33 }, opts)
    expect(plan.siteUpdate).toMatchObject({ id: 'early', next: { latitude: 12, longitude: -33, street: 'Second Ave' } })
    expect(plan.notices.map((n) => n.personId).sort()).toEqual(['p1', 'p2', 'p3'])
    expect(plan.updates).toEqual([])
    expect(plan.deletes).toEqual([])
  })
})
