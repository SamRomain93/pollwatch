import 'server-only'
import { and, eq, gte } from 'drizzle-orm'
import { db } from '../db'
import { elections } from '../db/schema'
import { easternDateKey } from '../time'
import { install } from '../setup/install'
import type { Schedule } from '../setup/schedule'

export async function createElection(plan: Schedule) {
  const [id] = await install(db, plan, 'new')
  return id
}

// Compare the old flag too: an outdated button must not invert a newer choice.
export async function changeEnrollment(id: string, open: boolean) {
  const [saved] = await db
    .update(elections)
    .set({ shiftSignupsOpen: open })
    .where(
      and(
        eq(elections.id, id),
        eq(elections.isActive, true),
        eq(elections.shiftSignupsOpen, !open),
        open ? gte(elections.electionDate, easternDateKey(new Date())) : undefined,
      ),
    )
    .returning({ name: elections.name })
  return saved
}
