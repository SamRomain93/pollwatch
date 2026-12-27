import { expect, it } from 'vitest'
import { reviewDraft } from './preview'
import { ELECTION_TZ } from '../time'

it('uses exactly the edited locations and window order in the confirmation form', () => {
  const data = new FormData()
  for (const [key, value] of Object.entries({
    name: 'Town Election',
    kind: 'special',
    date: '2099-11-10',
    dayCsv: 'name,street,city\nHall,2 St,Town',
    earlyCsv: 'not active',
    dayStart: '08:00',
    dayEnd: '12:00',
  }))
    data.append(key, value)
  data.append('dayStart', '13:00')
  data.append('dayEnd', '15:00')
  const preview = reviewDraft(data, 'ZZ')
  expect(preview.plan.sites.election_day[0].state).toBe('ZZ')
  expect(JSON.parse(preview.payload).defaultState).toBe('ZZ')
  expect(preview.plan.shiftCount).toBe(2)
  expect(JSON.parse(preview.payload)).toMatchObject({
    zone: ELECTION_TZ,
    earlyCsv: '',
    election: {
      slug: 'town-election-2099-11-10',
      electionDayShifts: [
        { start: '08:00', end: '12:00' },
        { start: '13:00', end: '15:00' },
      ],
    },
  })
  data.set('date', '2001-01-01')
  expect(() => reviewDraft(data, 'ZZ')).toThrow(/past/i)
})
