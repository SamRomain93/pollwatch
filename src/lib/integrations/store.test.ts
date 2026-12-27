import { type SQL } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { volunteerEvents } from './calendar-store'
import { create, findScopes, list, readSites } from './store'
import { claim, finish } from './webhook-store'

const execute = vi.hoisted(() => vi.fn())
vi.mock('@/lib/db', () => ({ db: { execute } }))
const dialect = new PgDialect()
const user = '10000000-0000-4000-8000-555555555555'
const volunteer = '20000000-0000-4000-8000-555555555555'
const assignment = '30000000-0000-4000-8000-555555555555'
const lastQuery = () => dialect.sqlToQuery(execute.mock.lastCall?.[0] as SQL)

beforeEach(() => execute.mockReset().mockResolvedValue({ rows: [] }))

describe('compiled integration queries (no database)', () => {
  it('decodes raw PostgreSQL timestamps before rendering keys, calendars and events', async () => {
    const raw = '2032-11-02 08:00:00-07'
    const time = new Date('2032-11-02T15:00:00Z')
    execute.mockResolvedValueOnce({ rows: [{ expiresAt: raw }] })
    expect((await list(user))[0].expiresAt).toEqual(time)
    execute.mockResolvedValueOnce({ rows: [{ startsAt: raw, endsAt: raw, createdAt: raw }] })
    expect((await volunteerEvents(user, volunteer, assignment))[0]).toMatchObject({
      startsAt: time, endsAt: time, createdAt: time,
    })
    execute.mockResolvedValueOnce({ rows: [{ occurredAt: raw }] })
    expect((await claim('a'.repeat(64), 1))[0].occurredAt).toEqual(time)
  })

  it('binds the active user, volunteer and assignment independently', async () => {
    await volunteerEvents(user, volunteer, assignment)
    const result = lastQuery()
    expect(result.params).toEqual([user, volunteer, assignment, 1])
    expect(result.sql).toMatch(/u\.id = \$1::uuid AND u\.is_active AND a\.volunteer_id = \$2::uuid/)
    expect(result.sql).toMatch(/a\.id = \$3::uuid/)
    expect(result.sql).toContain("a.attendance <> 'no_show'")
    await volunteerEvents(user, volunteer, null)
    expect(lastQuery().sql).toContain("a.attendance <> 'no_show'")
    expect(result.sql).not.toContain(assignment)
  })

  it('binds inputs and checks active owner, active elections and key revocation at the storage boundary', async () => {
    const label = "Test 'quoted' key"
    const hash = '0'.repeat(64)
    await create(user, label, ['sites:read'], hash)
    expect(lastQuery().params).toEqual([label, 'sites:read', hash, user])
    expect(lastQuery().sql).not.toContain(label)
    expect(lastQuery().sql).toContain("role = 'owner' AND is_active")
    await findScopes(hash)
    expect(lastQuery().params).toEqual([hash])
    expect(lastQuery().sql).toContain('k.revoked_at IS NULL AND k.expires_at > now()')
    await readSites('stub', null, 5)
    expect(lastQuery().params).toEqual(['stub', null, null, 5])
    expect(lastQuery().sql).toContain('e.slug = $1 AND e.is_active')
  })

  it('claims due rows on one destination and fences the write back to the current lease', async () => {
    const destination = 'a'.repeat(64)
    await claim(destination, 8)
    expect(lastQuery().params).toEqual([destination, 6, 8])
    expect(lastQuery().sql).toContain('FOR UPDATE SKIP LOCKED')
    expect(lastQuery().sql).toContain('c.destination = q.destination AND c.enabled_until > now()')
    await finish({ id: assignment, kind: 'assignment.changed', attempts: 1, claimId: user, occurredAt: new Date(0) }, 'retry', 60)
    expect(lastQuery().params).toEqual([60, assignment, user])
    expect(lastQuery().sql).toContain('WHERE id = $2::uuid AND claim_id = $3::uuid AND lease_until > now()')
  })
})
