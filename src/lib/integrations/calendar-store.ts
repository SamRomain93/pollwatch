import 'server-only'

import { sql } from 'drizzle-orm'

import { db } from '@/lib/db'
import type { CalendarEvent } from './calendar'
import type { RawRow } from './store'

export async function volunteerEvents(userId: string, volunteerId: string, assignmentId: string | null) {
  // Both identity values come from the session, not from the URL. Recheck the
  // active account and its volunteer association in the data-read statement.
  const window = assignmentId === null ? sql`s.ends_at >= now()` : sql`a.id = ${assignmentId}::uuid`
  return (await db.execute<RawRow<CalendarEvent>>(sql`
    SELECT a.id AS "assignmentId", a.slot, a.created_at AS "createdAt",
           s.starts_at AS "startsAt", s.ends_at AS "endsAt", e.name AS election,
           l.name, l.street, l.city, l.state, l.postal_code AS "postalCode"
    FROM public.users u
    JOIN public.shift_assignments a ON a.volunteer_id = u.volunteer_id
    JOIN public.shifts s ON s.id = a.shift_id
    JOIN public.elections e ON e.id = s.election_id
    JOIN public.locations l ON l.id = s.location_id
    WHERE u.id = ${userId}::uuid AND u.is_active AND a.volunteer_id = ${volunteerId}::uuid
      AND a.attendance <> 'no_show' AND ${window}
    ORDER BY s.starts_at, a.id
    LIMIT ${assignmentId === null ? 500 : 1}
  `)).rows.map(row => ({
    ...row,
    startsAt: new Date(row.startsAt),
    endsAt: new Date(row.endsAt),
    createdAt: new Date(row.createdAt),
  }))
}
