import { describe, expect, it } from 'vitest'
import { readSites } from './sites'

const day = 'election_day'
const header = 'name,street,city,state,zip,precincts\n'
const line = 'Library,12 Main St,Sample City,MA,02112,001 002'
describe('locations from a spreadsheet', () => {
  it('handles BOM, common header aliases, escaped quotes, and leading zeros', () => {
    expect(
      readSites(
        '\uFEFFVenue,Address,city,State,ZIP Code,Precinct\r\n"East, ""A""",12 Road,Town,ma,02112,"001, 005a"\r\n',
        day,
      ),
    ).toEqual([
      {
        slug: 'east-a',
        name: 'East, "A"',
        street: '12 Road',
        city: 'Town',
        state: 'MA',
        postalCode: '02112',
        precincts: ['001', '005A'],
      },
    ])
  })
  it('accepts tab-pasted data with missing optional columns', () => {
    expect(readSites('Name\tStreet\tCity\nPark\t12 Hill\tTown', day, 'ZZ')[0]).toMatchObject({
      slug: 'park', state: 'ZZ',
      postalCode: null,
    })
  })
  it.each([
    [header + line + '\n' + line, /row 3.*slug/i],
    [header + line.replace('02112', '2112'), /row 2.*ZIP/],
    [header + '"missing', /row 2.*quote/i],
    [header + line + ',extra', /row 2.*column/i],
    [header + line + '\n' + line.replace('Library', 'Annex'), /precinct.*001/i],
    ['name,street,city,Address\nA,B,C,D', /duplicate/i],
    [header + line.replace('Library', '=1'), /row 2.*name/i],
  ] as const)(
    'reports the offending row or header without importing part of a sheet',
    (source, reason) => {
      expect(() => readSites(source, day)).toThrow(reason)
    },
  )
})

import { schedule } from './schedule'
import { csvRow } from './sites'
const place = header + line
const days = [
  { start: '08:00', end: '12:00' },
  { start: '12:00', end: '18:00' },
]
const event = {
  slug: 'city-2032',
  name: 'City 2032',
  kind: 'municipal',
  electionDate: '2032-11-02',
  electionDayShifts: days,
}
const early = { start: '2032-10-29', end: '2032-10-31', shifts: days.slice(0, 1) }
const hall = 'Name,Street,City,State\n' + csvRow(['Room "3", East', '10 Birch', 'Hill','ZZ'])

it('previews the actual set of shifts, defaults closed and accepts an optional early period', () => {
  const plan = schedule([{ ...event, earlyVoting: early }], place, hall)
  expect(plan.shiftCount).toBe(5)
  expect(plan.cycles[0].values.shiftSignupsOpen).toBe(false)
  expect(plan.sites.early_voting[0].name).toBe('Room "3", East')
  expect(plan.cycles[0].slots.map((s) => s.shiftDate)).toEqual([
    '2032-10-29',
    '2032-10-30',
    '2032-10-31',
    '2032-11-02',
    '2032-11-02',
  ])
})
it.each([
  [{ electionDate: '2032-02-31' }, /electionDate/],
  [{ earlyVoting: early }, /early voting.*location/i],
  [{ electionDayShifts: [days[1], days[0]] }, /overlap|order/i],
  [{ electionDayShifts: [{ start: '12:00', end: '12:00' }] }, /end/i],
  [{ shiftSignupsOpen: 'false' }, /shiftSignupsOpen/],
  [{ unknown: true }, /unrecognized/i],
  [{ designationDeadlines: { electionDay: '2032-03-14T02:30' } }, /time/i],
])('rejects malformed dates, flags or windows before any persistence', (changes, reason) => {
  expect(() => schedule([{ ...event, ...changes }], place, '')).toThrow(reason)
})
it('does not accidentally multiply one election or create it without sites', () => {
  expect(() => schedule([event, event], place, '')).toThrow(/duplicate/i)
  expect(() => schedule([event], '', '')).toThrow(/election day.*location/i)
})
