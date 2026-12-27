import { getTableColumns } from 'drizzle-orm'
import type { Client } from 'pg'
import { beforeEach, expect, it, vi } from 'vitest'
import type { AdminContext } from '../auth/dal'
import { elections, shifts } from '../db/schema'
import type { Draft } from './planner'
import { commitChange, previewChange } from './storage'

// Exercise the real Drizzle transaction and query builders with a synthetic
// driver. This checks query order/parameters, not native PostgreSQL behavior.
const driver = vi.hoisted(() => ({ query: vi.fn() }))
vi.mock('../db', async () => {
  const { drizzle } = await import('drizzle-orm/node-postgres')
  const schema = await import('../db/schema')
  return { db: drizzle({ client: driver as unknown as Client, schema }) }
})

const ctx = { user: { userId: 'owner', username: 'fictional-owner' }, role: 'owner', can: () => true } as unknown as AdminContext
const draft: Draft = { op: 'windows', electionId: 'election', mode: 'close', kind: 'election_day', locationId: null, from: '2098-06-04', through: '2098-06-04', holidays: [], skipWeekends: false }
const election = {
  id: 'election', name: 'Example election', kind: 'special', slug: 'example', electionDate: draft.from,
  earlyVotingStart: null, earlyVotingEnd: null, earlyVotingShifts: [], electionDayShifts: [{ start: '08:00', end: '12:00' }],
  designationDeadlineEarlyVoting: null, designationDeadlineElectionDay: null, isActive: true, shiftSignupsOpen: true,
  signupsClosedNote: null, createdAt: '2030-01-01T12:00:00Z',
}
const shift = {
  id: 'shift', electionId: election.id, locationId: 'site', shiftDate: draft.from,
  startsAt: '2098-06-04T12:00:00Z', endsAt: '2098-06-04T16:00:00Z', sortOrder: 0, primaryCapacity: 3, backupCapacity: 2,
}
let trace: string[], review: unknown, used: boolean, person: string

beforeEach(() => {
  trace = []; review = null; used = false; person = 'fixture-person'
  driver.query.mockImplementation(async ({ text }: { text: string }, params: unknown[]) => {
    trace.push(text)
    if (text.startsWith('insert into "admin_audit"')) {
      if (params.includes('schedule.reviewed')) {
        const encoded = params.find((value) => typeof value === 'string' && value.includes('fingerprint'))
        review = JSON.parse(String(encoded))
        return { rows: [['receipt']] }
      }
      if (params.includes('schedule.committed')) { used = true; return { rows: [] } }
    }
    if (text.includes('from "admin_audit"')) {
      if (text.endsWith('for update')) return { rows: review ? [[review, new Date().toISOString()]] : [] }
      return { rows: used ? [['marker']] : [] }
    }
    if (text.startsWith("select public.integration_queue_event('election.changed')")) {
      expect(params).toEqual([election.id])
      expect(text).toContain('and is_active')
      return { rows: [] }
    }
    if (text.includes('from "users"')) return { rows: [['owner']] }
    if (text.includes('from "elections"')) {
      return { rows: [Object.keys(getTableColumns(elections)).map((k) => election[k as keyof typeof election])] }
    }
    if (text.includes('from "locations"')) return { rows: [['site', 'town-hall', 'election_day', 'Town Hall', '1 Main St', 'Example', 'AA', '00123', null, null]] }
    if (text.includes('from "location_precincts"')) return { rows: [] }
    if (text.startsWith('select') && text.includes('from "shifts"')) {
      return { rows: [[...Object.keys(getTableColumns(shifts)).map((k) => shift[k as keyof typeof shift]), election.name]] }
    }
    if (text.startsWith('select') && text.includes('from "shift_assignments"')) return { rows: [['assignment', 'shift', person, 'primary', 'pending']] }
    if (text.startsWith('select') && text.includes('from "waitlist"')) return { rows: [['queue', 'shift', 'queued-person']] }
    if (/^(begin|commit|rollback|set local|lock table|delete from)\b/.test(text)) return { rows: [] }
    throw new Error(`Unexpected fixture query: ${text}`)
  })
})

it('locks booking writers, preserves trigger-visible shift data during closure, and consumes the receipt', async () => {
  const preview = await previewChange(ctx, draft)
  expect(preview.review).toMatchObject({ released: 1, removedFromWaitlist: 1, recipients: 2 })
  expect(JSON.stringify(preview)).not.toContain(person)
  const preflight = vi.fn()
  trace.length = 0
  const result = await commitChange(ctx, draft, preview.receipt, preflight)
  expect(preflight).toHaveBeenCalledWith(2)
  expect(result.notices).toMatchObject([{ personId: person, kind: 'closed' }, { personId: 'queued-person', kind: 'closed' }])
  const lock = trace.findIndex((q) => q.startsWith('lock table'))
  expect(trace[lock]).toContain('"shift_assignments", "waitlist", "shifts"')
  expect(lock).toBeLessThan(trace.findIndex((q) => q.includes('from "elections"')))
  const deletes = trace.filter((q) => q.startsWith('delete'))
  expect(deletes.map((q) => q.split(' ')[2])).toEqual(['"shift_assignments"', '"waitlist"', '"shifts"'])
  expect(trace.findIndex(q => q.includes('integration_queue_event'))).toBeGreaterThan(trace.indexOf(deletes[2]))
  expect(trace.at(-1)).toBe('commit')
  await expect(commitChange(ctx, draft, preview.receipt, preflight)).rejects.toThrow(/was used/)
})

it('rolls back before any schedule write when the person holding a seat changes after review', async () => {
  const preview = await previewChange(ctx, draft)
  person = 'different-person'
  trace.length = 0
  const preflight = vi.fn()
  await expect(commitChange(ctx, draft, preview.receipt, preflight)).rejects.toThrow(/no longer matches/i)
  expect(preflight).not.toHaveBeenCalled()
  expect(trace.some((q) => q.startsWith('delete'))).toBe(false)
  expect(trace.some(q => q.includes('integration_queue_event'))).toBe(false)
  expect(trace.at(-1)).toBe('rollback')
})
