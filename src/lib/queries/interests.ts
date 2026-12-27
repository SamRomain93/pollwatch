import 'server-only'
import { desc } from 'drizzle-orm'
import type { AdminContext } from '@/lib/auth/dal'
import { db } from '@/lib/db'
import { pollWatcherInterests } from '@/lib/db/schema'

/** Interests lack regional scope. Only county-wide administrators may read. */
export async function listInterests(context: AdminContext, limit?: number) {
  if (!context.can('users.manage')) throw new Error('Forbidden')
  const query = db.select().from(pollWatcherInterests).orderBy(desc(pollWatcherInterests.createdAt))
  return limit ? query.limit(limit) : query
}
