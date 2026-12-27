import { expect, it } from 'vitest'
import type { Draft, SchedulePlan, Snapshot } from './planner'
import { matchesReview, scheduleFingerprint } from './receipts'

const now = new Date('2035-04-10T18:10Z')
const draft: Draft = { op: 'deadline', electionId: 'fixture', earlyDeadline: null, dayDeadline: null }
const snap: Snapshot = { election: null, slugTaken: false, sites: [], shifts: [], assignments: [], queue: [{ personId: 'one', shiftId: 's1', id: 'w1' }] }
const plan = { adds: [], deletes: [], updates: [], notices: [], review: {} } as unknown as SchedulePlan
const fingerprint = scheduleFingerprint(draft, snap, plan)

it('rejects tampered input and a same-count queue replacement', () => {
  const record = { detail: { fingerprint }, createdAt: new Date('2035-04-10T18:00:01Z') }
  const changed = scheduleFingerprint({ ...draft, dayDeadline: '2035-04-10T18:00' }, snap, plan)
  const swapped = scheduleFingerprint(draft, { ...snap, queue: [{ ...snap.queue[0], personId: 'two' }] }, plan)
  expect(matchesReview(record, fingerprint, now)).toBe(true)
  expect(matchesReview(record, changed, now)).toBe(false)
  expect(matchesReview(record, swapped, now)).toBe(false)
})

it('rejects expired and missing review receipts', () => {
  expect(matchesReview({ detail: { fingerprint }, createdAt: new Date('2035-04-10T17:54Z') }, fingerprint, now)).toBe(false)
  expect(matchesReview(undefined, fingerprint, now)).toBe(false)
})
