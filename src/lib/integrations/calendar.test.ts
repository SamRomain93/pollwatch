import { beforeEach, describe, expect, it, vi } from 'vitest'

import { GET as bulk } from '@/app/api/calendar/route'
import { GET as individual } from '@/app/api/calendar/[assignmentId]/route'
import { renderCalendar } from './calendar'

const mock = vi.hoisted(() => ({ getSessionUser: vi.fn(), volunteerEvents: vi.fn() }))
vi.mock('@/lib/auth/session', () => ({ getSessionUser: mock.getSessionUser }))
vi.mock('./calendar-store', () => ({ volunteerEvents: mock.volunteerEvents }))

const assignmentId = '11111111-2222-4333-8444-555555555555'
const volunteerId = '00000000-2222-4333-8444-555555555555'
const userId = '00000000-0000-4000-8000-555555555555'
const event = {
  assignmentId, slot: 'backup' as const, startsAt: new Date('2026-11-01T01:30:00-04:00'),
  endsAt: new Date('2026-11-01T01:30:00-05:00'), createdAt: new Date('2026-10-20T15:00:00Z'),
  election: 'Sample; Election, 2026', name: 'Hall\\West\r\nATTENDEE:sentinel@example.test',
  street: '100 Test Ave', city: 'Sample City', state: 'ZZ', postalCode: '00001',
  volunteerEmail: 'another@example.test',
}
const request = new Request(`https://example.test/api/calendar/${assignmentId}`)
const context = (id = assignmentId) => ({ params: Promise.resolve({ assignmentId: id }) })

beforeEach(() => vi.resetAllMocks())

describe('private iCalendar downloads', () => {
  it('authenticates before reading either view and rejects a non-volunteer account', async () => {
    mock.getSessionUser.mockResolvedValue(null)
    expect((await bulk()).status).toBe(401)
    expect((await individual(request, context())).status).toBe(401)
    mock.getSessionUser.mockResolvedValue({ userId, role: 'owner', volunteerId: null })
    expect((await bulk()).status).toBe(403)
    expect(mock.volunteerEvents).not.toHaveBeenCalled()
  })

  it('scopes both downloads to the signed-in user and never reveals foreign or missing assignments', async () => {
    mock.getSessionUser.mockResolvedValue({ userId, volunteerId })
    mock.volunteerEvents.mockResolvedValue([])
    expect((await individual(request, context('not-a-uuid'))).status).toBe(404)
    expect(mock.volunteerEvents).not.toHaveBeenCalled()
    expect((await individual(request, context())).status).toBe(404)
    expect(mock.volunteerEvents).toHaveBeenCalledExactlyOnceWith(userId, volunteerId, assignmentId)
    const empty = await bulk()
    expect(empty.status).toBe(200)
    expect(await empty.text()).not.toContain('BEGIN:VEVENT')
    expect(mock.volunteerEvents).toHaveBeenLastCalledWith(userId, volunteerId, null)
  })

  it('returns an attachment with no-store and does not export raw IDs or personal data', async () => {
    mock.getSessionUser.mockResolvedValue({ userId, volunteerId })
    mock.volunteerEvents.mockResolvedValue([event])
    const result = await individual(request, context())
    expect(result.headers.get('cache-control')).toContain('no-store')
    expect(result.headers.get('content-type')).toContain('text/calendar; charset=utf-8')
    expect(result.headers.get('content-disposition')).toBe('attachment; filename="pollwatcher-shift.ics"')
    const text = await result.text()
    expect(text).toContain('CLASS:PRIVATE\r\n')
    expect(text).not.toContain(assignmentId)
    expect(text).not.toContain('another@example.test')
  })

  it('preserves two distinct instants across the DST fallback, escapes text, and folds by UTF-8 octets', () => {
    const name = event.name + ' 🗳'.repeat(60)
    const calendar = renderCalendar([{ ...event, name }])
    const lines = calendar.split('\r\n')
    expect(lines.every((line) => Buffer.byteLength(line, 'utf8') <= 75)).toBe(true)
    expect(lines.some((line) => line.startsWith(' '))).toBe(true)
    expect(calendar).toContain('DTSTART:20261101T053000Z\r\nDTEND:20261101T063000Z\r\n')
    expect(calendar).toContain('SUMMARY:Backup — Sample\\; Election\\, 2026\r\n')
    expect(calendar.replaceAll('\r\n ', '')).toContain('LOCATION:Hall\\\\West\\nATTENDEE:sentinel@example.test')
    expect(calendar).not.toContain('\r\nATTENDEE:')
    expect(calendar.match(/UID:.*/)?.[0]).toBe(renderCalendar([event]).match(/UID:.*/)?.[0])
  })
})
