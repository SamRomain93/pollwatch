import 'server-only'

import { getSessionUser } from '@/lib/auth/session'
import { renderCalendar } from './calendar'
import { volunteerEvents } from './calendar-store'
import { isUuid, noStore } from './http'

const headers = { ...noStore, 'Referrer-Policy': 'no-referrer', 'Cross-Origin-Resource-Policy': 'same-origin' }

export async function calendarDownload(assignmentId: string | null) {
  try {
    const user = await getSessionUser()
    if (!user) return new Response('Sign in to download your calendar.', { status: 401, headers })
    if (!user.volunteerId) return new Response('Volunteer registration is required.', { status: 403, headers })
    if (assignmentId !== null && !isUuid(assignmentId)) return new Response('Not found.', { status: 404, headers })
    const events = await volunteerEvents(user.userId, user.volunteerId, assignmentId)
    if (assignmentId !== null && events.length === 0) return new Response('Not found.', { status: 404, headers })
    return new Response(renderCalendar(events), {
      headers: {
        ...headers,
        'Content-Type': 'text/calendar; charset=utf-8',
        'Content-Disposition': `attachment; filename="pollwatcher-${assignmentId === null ? 'shifts' : 'shift'}.ics"`,
      },
    })
  } catch {
    return new Response('Calendar unavailable.', { status: 503, headers })
  }
}
