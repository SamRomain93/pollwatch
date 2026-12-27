import 'server-only'
import { createHash } from 'node:crypto'
import type { Draft, SchedulePlan, Snapshot } from './planner'

const fifteenMinutes = 15 * 60 * 1000
export function scheduleFingerprint(draft: Draft, snapshot: Snapshot, plan: SchedulePlan) {
  // Bind the draft, the actual rows (not just counts), and the exact review.
  // Only this digest is stored; never log either snapshot or notices.
  return createHash('sha256').update(JSON.stringify(['schedule-review-v1', draft, snapshot, plan])).digest('hex')
}

export function matchesReview(record: { detail: unknown; createdAt: Date } | undefined, fingerprint: string, now: Date) {
  if (!record || !record.detail || typeof record.detail !== 'object' || !('fingerprint' in record.detail)) return false
  return record.detail.fingerprint === fingerprint && +record.createdAt > +now - fifteenMinutes
}
