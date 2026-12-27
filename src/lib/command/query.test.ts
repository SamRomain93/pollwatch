import type { Client } from 'pg'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readDashboard, readMatch, readReports } from './query'

const driver = vi.hoisted(() => vi.fn<(query: { text: string }, params: unknown[]) => Promise<{ rows: unknown[][] }>>())
vi.mock('@/lib/db', async () => {
  const { drizzle } = await import('drizzle-orm/node-postgres')
  return { db: drizzle({ client: { query: driver } as unknown as Client }) }
})

const election = ['election', 'Fixture Election', '2027-01-05', true]
const startsAt = '2027-01-05T16:30:00Z', endsAt = '2027-01-05T18:30:00Z'
const shift = ['shift', 'site', '2027-01-05', startsAt, endsAt, 2, 1]
const matchRow = (open: boolean, active = true) =>
  [...shift, open, 'election_day', active, 'site', 'Site', '1 Test Way', 'City', 'MA', '01234']
const when = '2026-12-20T12:30:00Z'

// Execute real Drizzle builders/mappers with an in-memory driver fixture. The test
// checks the generated SQL/data envelope, not PostgreSQL execution or constraints.
function queue(...answers: unknown[][][]) {
  driver.mockImplementation(async ({ text }) => {
    if (/^(begin|commit|rollback)/.test(text)) return { rows: [] }
    if (answers.length === 0) throw new Error(`Unexpected statement: ${text}`)
    return { rows: answers.shift()! }
  })
}
const sql = () => driver.mock.calls.map(([statement]) => statement.text)

beforeEach(() => {
  driver.mockReset()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2027-01-05T16:00:00Z'))
})
afterEach(() => { vi.useRealTimers() })

describe('command SQL adapter without a database', () => {
  it('loads a private-data-minimized, read-only coverage snapshot from the expected schema', async () => {
    queue([election], [[...shift, 'site', 'Civic Center', 'Sample City', 'election_day', 1.5, 2.5]],
      [['site', '004']], [['shift', 'primary', 'checked_in', 'approved', 'issued', when], ['shift', 'primary', 'no_show', null, null, null]],
      [['shift', 2]], [['release', 'old-shift', 'backup', startsAt, when, null]], [[1]])
    const view = await readDashboard('election')
    expect(view?.summary).toMatchObject({ partial: 1, checkedIn: 1, noShows: 1, waiting: 2 })
    expect(view?.sites).toMatchObject([{ name: 'Civic Center', precincts: ['004'], latitude: 1.5, longitude: 2.5 }])
    expect(view?.cancellations).toMatchObject([{ siteName: null, shiftId: 'old-shift' }])
    expect(sql().at(0)).toBe('begin isolation level repeatable read read only')
    expect(sql().at(-1)).toBe('commit')
    expect(sql().join(' ')).not.toMatch(/"(volunteers|email|cell_phone|birthdate|street)"|\b(insert|update|delete)\b/i)
  })

  it('derives reports by cycle without loading the volunteer roster', async () => {
    queue([election, ['archived', 'Older cycle', '2026-11-03', false]],
      [['election', startsAt, endsAt, 2, 1, 1, 0, 1, 1]], [['election', 3]], [['election', 4]])
    const report = await readReports()
    expect(report.elections).toMatchObject([{ id: 'election', partial: 1, noShows: 1, cancellations: 3, waiting: 4 }, { id: 'archived', shifts: 0 }])
    expect(sql().join(' ')).not.toMatch(/"volunteers"/)
  })

  it('orders the waitlist in SQL at PostgreSQL timestamp precision before serializing', async () => {
    queue([matchRow(false)], [], [], [], [])
    expect(await readMatch('election', 'shift')).toMatchObject({ siteName: 'Site', revision: expect.stringMatching(/^[a-f0-9]{64}$/) })
    expect(sql().find((statement) => statement.includes('from "waitlist"'))).toContain('order by "waitlist"."created_at" asc, "waitlist"."id" asc')
  })

  it('does not offer assignment after the shift starts, even with enrollment still open', async () => {
    vi.setSystemTime(new Date(startsAt))
    queue([matchRow(true)], [], [], [], [])
    expect(await readMatch('election', 'shift')).toMatchObject({ canAssign: false, primaryOpen: 2 })
  })

  it('does not offer assignment or candidates when every seat is filled', async () => {
    queue([matchRow(true)], [
      ['shift', 'primary', 'checked_in'], ['shift', 'primary', 'pending'], ['shift', 'backup', 'pending'],
    ], [])
    expect(await readMatch('election', 'shift')).toMatchObject({ canAssign: false, primaryOpen: 0, backupOpen: 0, candidates: [] })
  })

  it('does not offer replacements for an archived election', async () => {
    queue([matchRow(true, false)], [], [], [], [])
    expect(await readMatch('election', 'shift')).toMatchObject({ canAssign: false, candidates: [] })
    expect(sql().join(' ')).not.toContain('from "volunteer_cycles"')
  })
})
