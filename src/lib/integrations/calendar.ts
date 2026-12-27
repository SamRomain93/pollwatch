import 'server-only'

import { createHash } from 'node:crypto'
import { SLOT_LABEL } from '@/lib/config'

export type CalendarEvent = {
  assignmentId: string
  slot: keyof typeof SLOT_LABEL
  startsAt: Date
  endsAt: Date
  createdAt: Date
  election: string
  name: string
  street: string
  city: string
  state: string
  postalCode: string | null
}

function text(value: string) {
  return value.replace(/\r\n?/g, '\n').replace(/[\x00-\x09\x0b-\x1f\x7f]/g, '')
    .replaceAll('\\', '\\\\').replaceAll('\n', '\\n').replace(/[;,]/g, '\\$&')
}

function fold(line: string) {
  let output = ''
  let width = 0
  for (const point of line) {
    const size = Buffer.byteLength(point, 'utf8')
    if (width + size > 75) {
      output += '\r\n '
      width = 1
    }
    output += point
    width += size
  }
  return output
}

// The schedule stores UTC instants converted from the election's IANA time zone.
// UTC in the file preserves those instants through gaps/folds without VTIMEZONE.
const utc = (at: Date) => at.toISOString().replace(/[-:]|\.\d{3}/g, '')

export function renderCalendar(events: CalendarEvent[]) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//PollWatcher//Volunteer Shifts//EN', 'CALSCALE:GREGORIAN']
  for (const event of events) {
    const uid = createHash('sha256').update(`pollwatcher/calendar/${event.assignmentId}`).digest('base64url')
    const location = [event.name, event.street, event.city, [event.state, event.postalCode].filter(Boolean).join(' ')].filter(Boolean).join(', ')
    lines.push('BEGIN:VEVENT', `UID:${uid}@pollwatcher`, `DTSTAMP:${utc(event.createdAt)}`,
      `DTSTART:${utc(event.startsAt)}`, `DTEND:${utc(event.endsAt)}`,
      `SUMMARY:${text(`${SLOT_LABEL[event.slot]} — ${event.election}`)}`,
      `LOCATION:${text(location)}`, 'CLASS:PRIVATE', 'END:VEVENT')
  }
  return [...lines, 'END:VCALENDAR', ''].map(fold).join('\r\n')
}
