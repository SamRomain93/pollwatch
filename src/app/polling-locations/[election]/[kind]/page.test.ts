import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import KindPage from './page'

vi.mock('@/lib/queries/elections', () => ({ getElection: async () => ({
  id: 'fixture', slug: 'fixture', name: 'Example election', shiftSignupsOpen: false,
  earlyVotingStart: '2099-10-15', earlyVotingEnd: '2099-10-30', electionDate: '2099-11-03',
  electionDayShifts: [{}, {}], earlyVotingShifts: [{}, {}, {}],
}) }))
vi.mock('@/lib/queries/locations', () => ({ listLocations: async () => [
  { totalSlots: 4, precincts: ['A'] }, { totalSlots: 3, precincts: ['B', 'C'] },
] }))
vi.mock('@/components/location-list', () => ({ LocationList: () => null }))

it.each(['early-voting', 'election-day'])('displays saved seat totals instead of template counts for %s', async (kind) => {
  const html = renderToStaticMarkup(await KindPage({
    params: Promise.resolve({ election: 'fixture', kind }), searchParams: Promise.resolve({}),
  }))
  expect(html).toContain('7 total seats')
  expect(html).not.toMatch(/shifts a day|in 2 shifts/)
})
