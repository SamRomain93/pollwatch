import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import MyShiftsPage from '@/app/my-shifts/page'
import { ShiftBoard, type BoardShift } from '@/components/shift-board'
import type { MyShift } from '@/lib/queries/locations'

const getMyShifts = vi.hoisted(() => vi.fn())
vi.mock('@/lib/queries/locations', () => ({ getMyShifts }))
vi.mock('@/lib/auth/dal', () => ({ requireVolunteer: async () => ({ volunteerId: 'own', username: 'Volunteer' }) }))
vi.mock('@/app/sign-in/actions', () => ({ signOut: vi.fn() }))
vi.mock('@/app/polling-locations/actions', () => ({}))
vi.mock('@/app/admin/actions', () => ({}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))

const shift: MyShift = {
  assignmentId: 'active', attendance: 'pending', slot: 'primary',
  startsAt: new Date('2098-06-01T09:00Z'), endsAt: new Date('2098-06-01T12:00Z'), shiftDate: '2098-06-01',
  locationName: 'Test Hall', locationStreet: '1 Test St', locationCity: 'Example',
  locationKind: 'election_day', locationSlug: 'test-hall', electionName: 'Fixture Election', electionSlug: 'fixture',
}

async function myShifts() {
  return renderToStaticMarkup(await MyShiftsPage({ searchParams: Promise.resolve({}), params: Promise.resolve({}) }))
}

it('downloads the signed-in schedule or a single active shift, not a no-show or past assignment', async () => {
  getMyShifts.mockResolvedValue({ upcoming: [shift, { ...shift, assignmentId: 'missed', attendance: 'no_show' }],
    past: [{ ...shift, assignmentId: 'past', attendance: 'checked_in' }] })
  const html = await myShifts()
  expect(html).toContain('Upcoming (1)')
  expect(html).toContain('href="/api/calendar"')
  expect(html).toContain('href="/api/calendar/active"')
  expect(html).not.toMatch(/href="\/api\/calendar\/(missed|past)"/)
  expect(html).toContain('No-shows')
})

it('does not offer a schedule download or cancellation when only a no-show remains', async () => {
  getMyShifts.mockResolvedValue({ upcoming: [{ ...shift, attendance: 'no_show' }], past: [] })
  const html = await myShifts()
  expect(html).not.toContain('/api/calendar')
  expect(html).not.toContain('Cancel shift')
  expect(html).toContain('No-shows')
})

it('shows the location board download only for the viewer’s own active assignment', () => {
  const board: BoardShift = {
    ...shift, id: 'shift', revision: 'a'.repeat(64), sortOrder: 0, started: false, onWaitlist: false, myNoShow: false,
    slots: [{ slot: 'primary', capacity: 2, filled: 2, assignments: [
      { assignmentId: 'active', isMe: true, name: 'Self' },
      { assignmentId: 'another', isMe: false, name: 'Other' },
    ] }],
  }
  const html = renderToStaticMarkup(createElement(ShiftBoard, { shifts: [board], viewer: 'volunteer', signInHref: '/sign-in' }))
  expect(html).toContain('href="/api/calendar/active"')
  expect(html).not.toContain('/api/calendar/another')
  const missed = { ...board, myNoShow: true, slots: [] }
  expect(renderToStaticMarkup(createElement(ShiftBoard, { shifts: [missed], viewer: 'volunteer', signInHref: '/sign-in' }))).not.toContain('/api/calendar')
})

it('hides claims for an unconfirmed registrant but keeps the ability to leave an existing queue', () => {
  const board: BoardShift = {
    ...shift, id: 'shift', revision: 'a'.repeat(64), sortOrder: 0, started: false, onWaitlist: true, myNoShow: false,
    slots: [{ slot: 'primary', capacity: 2, filled: 1, assignments: [] }],
  }
  const html = renderToStaticMarkup(createElement(ShiftBoard, {
    shifts: [board], viewer: 'volunteer', signInHref: '/sign-in', signupBlock: 'registration',
  }))
  expect(html).not.toContain('Take poll watcher')
  expect(html).toContain('Complete volunteer registration')
  expect(html).toContain('Leave waitlist')
})