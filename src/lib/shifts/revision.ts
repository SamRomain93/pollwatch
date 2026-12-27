import 'server-only'

import { createHash } from 'node:crypto'
import { z } from 'zod'
import { locations, type shifts } from '@/lib/db/schema'

export const bookingSite = {
  id: locations.id,
  name: locations.name, street: locations.street, city: locations.city,
  state: locations.state, postalCode: locations.postalCode,
}
export const revisionSchema = z.string().regex(/^[a-f0-9]{64}$/)

// A change detector, not authorization. A schedule edit can retain the shift ID.
// Exclude occupancy: other claims should not invalidate a remaining open seat.
export function bookingRevision(
  shift: Pick<typeof shifts.$inferSelect, 'id' | 'startsAt' | 'endsAt'>,
  site: Pick<typeof locations.$inferSelect, keyof typeof bookingSite>,
) {
  const terms = [shift.id, shift.startsAt, shift.endsAt, site.id, site.name, site.street, site.city, site.state, site.postalCode]
  return createHash('sha256').update(JSON.stringify(terms)).digest('hex')
}
