import 'server-only'

import { and, eq, sql, type SQLWrapper } from 'drizzle-orm'
import { volunteerCycles, volunteers } from '@/lib/db/schema'

/** Join a volunteer's status for this election only. Missing cycles are allowed. */
export function placementCycle(electionId: string | SQLWrapper) {
  return and(eq(volunteerCycles.volunteerId, volunteers.id), eq(volunteerCycles.electionId, electionId))
}

/** SQL counterpart to eligibleForPlacement, for readers joining placementCycle. */
export const placementCondition = and(eq(volunteers.confirmedEligibility, true),
  sql`${volunteerCycles.approval} is distinct from 'declined'`,
  sql`${volunteerCycles.credential} is distinct from 'revoked'`)