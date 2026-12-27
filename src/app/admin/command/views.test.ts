import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Dashboard, Reports, Sheet } from '@/lib/command/query'
import { CoverageBoard, EmergencySheet, ElectionReports } from './views'

const election = { id: 'election', name: 'Sample election', date: '2027-01-05', active: true }
const generatedAt = '2027-01-05T16:00:00Z'
const site = { id: 'a', name: 'Civic Center', city: 'Sample City', kind: 'election_day' as const, latitude: 1.5, longitude: 2.5, precincts: ['004', '017'] }
const shift = { id: 's', locationId: 'a', date: '2027-01-05', startsAt: '2027-01-05T16:30:00Z', endsAt: '2027-01-05T18:30:00Z',
  primaryCapacity: 2, backupCapacity: 1, primary: 1, backup: 0, primaryOpen: 1, backupOpen: 1, checkedIn: 1, noShows: 1, waiting: 2,
  status: 'partial' as const, shortageSoon: true, readinessReview: 1,
}
const summary = { staffed: 0, partial: 1, uncovered: 0, shortagesSoon: 1, primaryOpen: 1, backupOpen: 1, checkedIn: 1, noShows: 1, waiting: 2 }
const stub = () => {}

describe('accessible command surfaces', () => {
  it('shows geographic and coverage data in text, includes unmapped sites and keeps contact details off the dashboard', () => {
    const dashboard: Dashboard = { election, elections: [election], generatedAt, timeZone: 'America/New_York', shifts: [shift],
      sites: [site, { ...site, id: 'b', name: 'Unmapped Library', latitude: null, longitude: null }], summary, cancellationCount: 1,
      cancellations: [{ id: 'c', siteName: null, slot: 'backup', startsAt: shift.startsAt, cancelledAt: generatedAt, shiftId: null }],
    }
    const html = renderToStaticMarkup(createElement(CoverageBoard, { data: dashboard, group: 'precinct', setGroup: stub, openMatch: stub }))
    for (const text of ['Shortages', 'Checked in', 'No-show', 'Waitlist', 'Partial', 'Readiness review',
      'Coverage map', 'Civic Center', 'Unmapped Library', 'Missing coordinates', 'Precinct 004', 'Precinct 017', 'Removed or unknown site']) expect(html).toContain(text)
    expect(html).toContain('role="img"')
    expect(html).not.toMatch(/https?:\/\/|mailto:|tel:/)
  })

  it('renders a date-scoped confidential print sheet with real operational contact and readiness only', () => {
    const sheet: Sheet = { election, generatedAt, timeZone: 'America/New_York', dates: [shift.date], selectedDate: shift.date,
      shifts: [{ ...shift, siteName: site.name, street: '100 Civic Way', city: site.city, state: 'ZZ', roster: [{ shiftId: 's', slot: 'primary',
        attendance: 'checked_in', firstName: 'Fixture', lastName: 'Volunteer', phone: '555-0100', approval: 'approved', credential: 'issued', trainedAt: null }] }],
    }
    const html = renderToStaticMarkup(createElement(EmergencySheet, { data: sheet, selectDate: stub, print: stub }))
    for (const text of ['id="command-emergency-sheet"', 'CONFIDENTIAL', '2027-01-05', '100 Civic Way', 'Fixture Volunteer', '555-0100', 'Training not recorded', 'Print staffing sheet']) expect(html).toContain(text)
    expect(html).not.toMatch(/home address|birthdate|mailto:/i)
  })

  it('includes retired elections alongside active cycles in the aggregate report', () => {
    const reports: Reports = { generatedAt, timeZone: 'America/New_York', elections: [
      { ...election, ...summary, shifts: 1, cancellations: 1 }, { ...election, id: 'retired', name: 'Past election', active: false, ...summary, shifts: 1, cancellations: 1 },
    ] }
    const html = renderToStaticMarkup(createElement(ElectionReports, { data: reports }))
    for (const text of ['Multi-election report', 'Sample election', 'Past election', 'Archived', 'Cancellations', 'No-shows', 'Waitlist entries']) expect(html).toContain(text)
  })
})
