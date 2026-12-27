import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'

vi.mock('@/lib/queries/elections', () => ({ getElection: async () => ({
  id: 'fixture', slug: 'fixture', name: 'Example election', kind: 'general',
  shiftSignupsOpen: true, electionDate: '2099-11-03', electionDayShifts: [{}, {}], earlyVotingShifts: [],
}) }))
vi.mock('@/lib/queries/locations', () => ({
  listLocations: async (kind: string) => kind === 'early_voting' ? [] : [
    { totalSlots: 3, filledSlots: 1 }, { totalSlots: 1, filledSlots: 0 },
  ],
}))
import ElectionPage from './page'

it('reports actual saved seats across sites, not fixed per-shift or daily template counts', async () => {
  const html = renderToStaticMarkup(await ElectionPage({
    params: Promise.resolve({ election: 'fixture' }), searchParams: Promise.resolve({}),
  }))
  expect(html).not.toMatch(/2 per shift|shifts a day/)
  expect(html).toContain('4 total seats')
  expect(html).toContain('/polling-locations/fixture/election-day')
})
