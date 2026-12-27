import { describe, expect, it } from 'vitest'
import { coverage, coverageMap, matchReplacements, summarize, type CommandShift, type MatchPerson } from './model'

const now = new Date('2027-01-05T16:00:00Z')
const base: CommandShift = {
  id: 'first', locationId: 'site', startsAt: '2027-01-05T16:30:00Z',
  endsAt: '2027-01-05T18:30:00Z', primaryCapacity: 2, backupCapacity: 1,
}

function person(id: string, patch: Partial<MatchPerson> = {}): MatchPerson {
  return { id, name: id, approval: 'approved', credential: 'issued', trainedAt: '2027-01-01T00:00:00Z',
    confirmedEligibility: true, availability: [{ date: '2027-01-05', start: '08:30', end: '10:30' }], ...patch }
}

describe('command staffing', () => {
  it('separates capacity, actual attendance, waitlist entries and shift status', () => {
    const attended = coverage(base, [
      { slot: 'primary', attendance: 'checked_in' }, { slot: 'primary', attendance: 'no_show' },
      { slot: 'backup', attendance: 'pending' },
    ], 3, now)
    const uncovered = coverage({ ...base, backupCapacity: 0 }, [{ slot: 'primary', attendance: 'no_show' }], 0, now)
    const staffed = coverage({ ...base, primaryCapacity: 1, backupCapacity: 0 }, [{ slot: 'primary', attendance: 'pending' }], 1, now)
    expect(attended).toMatchObject({ status: 'partial', primary: 1, backup: 1, primaryOpen: 1, backupOpen: 0, checkedIn: 1, noShows: 1, waiting: 3, shortageSoon: true })
    expect(coverage(base, [{ slot: 'backup', attendance: 'pending' }], 0, now).status).toBe('uncovered')
    expect(summarize([attended, uncovered, staffed])).toMatchObject({ staffed: 1, partial: 1, uncovered: 1, shortagesSoon: 2, checkedIn: 1, noShows: 2, waiting: 4 })
  })

  it('includes ongoing shortages but excludes ended or distant shifts', () => {
    const f = (start: string, end: string) => coverage({ ...base, startsAt: `2027-01-05T${start}:00Z`, endsAt: `2027-01-05T${end}:00Z` }, [], 0, now).shortageSoon
    expect([f('15:00', '16:30'), f('15:00', '16:00'), f('18:00', '19:00'), f('18:01', '19:00')]).toEqual([true, false, true, false])
  })

  it('ranks eligible available candidates by waitlist FIFO and excludes conflicting bookings', () => {
    const people = [person('never-trained', { trainedAt: null }), person('not-yet-trained', { trainedAt: '2027-02-01T00:00:00Z' }),
      person('unapproved', { approval: 'pending' }), person('revoked', { credential: 'revoked' }),
      person('outside-local-time', { availability: [{ date: '2027-01-05', start: '16:30', end: '18:30' }] }),
      person('no-data', { availability: [{}] }), person('right-at-end'), person('conflict'), person('same-shift-no-show'), person('oldest'), person('newest')]
    const bookings = [
      { volunteerId: 'conflict', id: 'different-election', startsAt: '2027-01-05T16:00:00Z', endsAt: '2027-01-05T16:31:00Z', attendance: 'pending' },
      { volunteerId: 'right-at-end', id: 'adjacent', startsAt: '2027-01-05T18:30:00Z', endsAt: '2027-01-05T19:00:00Z', attendance: 'checked_in' },
      { volunteerId: 'same-shift-no-show', ...base, attendance: 'no_show' },
      { volunteerId: 'newest', ...base, id: 'unrelated-no-show', attendance: 'no_show' },
    ] as const
    const wait = [{ volunteerId: 'newest', createdAt: '2027-01-03' }, { volunteerId: 'oldest', createdAt: '2027-01-02' }]
    expect(matchReplacements(base, people, bookings, wait, 'America/Los_Angeles', now)).toEqual([
      { id: 'oldest', name: 'oldest', waitlisted: true }, { id: 'newest', name: 'newest', waitlisted: true },
      { id: 'right-at-end', name: 'right-at-end', waitlisted: false },
    ])
  })

  it('requires uninterrupted election-local availability across midnight', () => {
    const shift = { ...base, startsAt: '2027-01-06T07:30:00Z', endsAt: '2027-01-06T08:30:00Z' }
    const windows = [{ date: '2027-01-05', start: '23:30', end: '24:00' }, { date: '2027-01-06', start: '00:00', end: '00:30' }]
    const people = [person('continuous', { availability: windows }), person('gap', { availability: [windows[0], { ...windows[1], start: '00:01' }] })]
    expect(matchReplacements(shift, people, [], [], 'America/Los_Angeles', now).map((row) => row.id)).toEqual(['continuous'])
  })

  it('does not shortlist an imported contact even if availability and readiness were recorded', () => {
    const imported = person('imported', { confirmedEligibility: false })
    expect(matchReplacements(base, [imported], [], [{ volunteerId: imported.id, createdAt: '2027-01-02' }],
      'America/Los_Angeles', now)).toEqual([])
  })

  it('preserves west/east and north/south from actual coordinates, lists omissions and does not stretch an axis', () => {
    const sites = [
      { id: 'east', latitude: 1, longitude: 2 }, { id: 'west', latitude: 1, longitude: 1 },
      { id: 'north', latitude: 1.25, longitude: 1 }, { id: 'missing', latitude: null, longitude: 1 },
      { id: 'invalid', latitude: 91, longitude: 2 },
    ]
    const { points: [east, west, north], missing } = coverageMap(sites)
    expect(east.x).toBeGreaterThan(west.x)
    expect(north.y).toBeLessThan(west.y)
    expect(east.x - west.x).toBeGreaterThan(west.y - north.y)
    expect(east.y).toBe(west.y)
    expect(missing.map((site) => site.id)).toEqual(['missing', 'invalid'])
  })
})
