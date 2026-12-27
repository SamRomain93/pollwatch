import { describe, expect, it } from 'vitest'
import { getTableConfig } from 'drizzle-orm/pg-core'
import * as schema from './schema'

describe('portable storage', () => {
  it('does not require or infer sensitive data', () => {
    const v = schema.volunteers
    for (const c of [v.street,v.birthdate,v.city,v.postalCode,v.state,v.precinct,v.cellPhone]) {
      expect(c.notNull, c.name).toBe(false)
      expect(c.hasDefault, c.name).toBe(false)
    }
    expect(v.smsConsentAt?.hasDefault).toBe(false)
    expect(schema.locations.state.hasDefault).toBe(false)
  })
  it('retains single booking per volunteer, not per role', () => {
    const ix = getTableConfig(schema.shiftAssignments).indexes.map(i => i.config.name)
    expect(ix).not.toContain('shift_assignments_slot_unique')
    expect(ix).toContain('shift_assignments_volunteer_unique')
    expect(schema.shifts.primaryCapacity?.default).toEqual(1)
    expect(schema.shifts.backupCapacity?.default).toEqual(1)
    expect(schema.shiftAssignments.attendance?.default).toBe('pending')
  })
  it('uses per-election records and unique queue entries', () => {
    expect(schema.waitlist).toBeDefined()
    expect(schema.volunteerCycles).toBeDefined()
    for (const t of [schema.waitlist, schema.volunteerCycles]) {
      const info = getTableConfig(t)
      expect(info.indexes.some(i => i.config.unique)).toBe(true)
      expect(info.foreignKeys.every(f => f.onDelete === 'cascade')).toBe(true)
    }
  })
})

import { readFileSync } from 'node:fs'
const migration = readFileSync('drizzle/0019_portable.sql', 'utf8')
it.each(['volunteer_cycles','cancellations','waitlist'])('keeps %s server-only', name => {
  expect(migration).toContain(`ALTER TABLE "${name}" ENABLE ROW LEVEL SECURITY`)
  expect(migration).toContain(`REVOKE ALL ON TABLE public."${name}" FROM PUBLIC`)
})
it('enforces capacity and retains released-shift history at the write boundary', () => {
  expect(migration).toMatch(/CREATE TRIGGER capacity_guard/)
  expect(migration).toMatch(/CREATE TRIGGER record_cancellation/)
})
