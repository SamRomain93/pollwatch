import 'server-only'
import { ne, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { shiftAssignments, shifts } from '@/lib/db/schema'

// Never sum capacity over joined assignment rows: a three-person shift would
// be counted three times. Reduce bookings to one row per shift before joining.
export function occupiedByShift() {
  return db.select({
    shiftId: shiftAssignments.shiftId,
    occupied: sql<number>`count(*)::int`.as('occupied'),
  }).from(shiftAssignments).where(ne(shiftAssignments.attendance, 'no_show'))
    .groupBy(shiftAssignments.shiftId).as('booked')
}
export const totalSeats = sql<number>`coalesce(sum(${shifts.primaryCapacity} + ${shifts.backupCapacity}), 0)::int`
export const totalOccupied = (booked: ReturnType<typeof occupiedByShift>) =>
  sql<number>`coalesce(sum(${booked.occupied}), 0)::int`
