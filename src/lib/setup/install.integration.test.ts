import { expect, it } from 'vitest'
import { Pool } from 'pg'
import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from '../db/schema'
import { schedule } from './schedule'
import { install } from './install'

const url = process.env.INTEREST_TEST_DATABASE_URL
it.skipIf(!url)(
  'installs closed elections atomically and never overwrites a shared site or duplicates a shift',
  async () => {
    const target = new URL(url!)
    if (
      !['localhost', '127.0.0.1'].includes(target.hostname) ||
      target.pathname !== '/pollwatch_interest_qa' ||
      target.search ||
      !['postgresql:', 'postgres:'].includes(target.protocol)
    )
      throw new Error('Use the dedicated local QA database')
    const pool = new Pool({ connectionString: url })
    const db = drizzle(pool, { schema })
    const key = `qa-${crypto.randomUUID()}`
    const event = {
      slug: key,
      name: 'Example event',
      kind: 'municipal',
      electionDate: '2098-06-10',
      electionDayShifts: [{ start: '09:00', end: '12:00' }],
    }
    const csv = `slug,name,street,city,state,zip,precincts\n${key},Hall,1 Example Rd,Town,ZZ,02110,001 002`
    const plan = schedule([event], csv, '', 'ZZ')
    try {
      await install(db, plan, 'new')
      const result = await pool.query(
        'SELECT shift_signups_open, postal_code, precinct FROM elections e JOIN shifts s ON s.election_id=e.id JOIN locations l ON l.id=s.location_id JOIN location_precincts p ON p.location_id=l.id WHERE e.slug=$1 ORDER BY precinct',
        [key],
      )
      expect(result.rows).toEqual(
        ['001', '002'].map((precinct) => ({
          shift_signups_open: false,
          postal_code: '02110',
          precinct,
        })),
      )
      const conflict = schedule([event], csv.replace(key, key + '-other'), '')
      await expect(install(db, conflict, 'new')).rejects.toThrow(/already exists/)
      expect(
        (await pool.query('select id from locations where slug=$1', [key + '-other'])).rowCount,
      ).toBe(0)
      await expect(
        install(
          db,
          schedule([{ ...event, slug: key + '-other' }], csv.replace('1 Example', '2 Example'), ''),
          'new',
        ),
      ).rejects.toThrow(/different/i)
      await install(db, plan, 'repeat')
      await expect(
        install(db, schedule([{ ...event, electionDate: '2098-06-11' }], csv, ''), 'repeat'),
      ).rejects.toThrow(/schedule/i)
      const saved = await pool.query(
        'select e.election_date::text d from shifts s join elections e on e.id=s.election_id where e.slug=$1',
        [key],
      )
      expect(saved.rows).toEqual([{ d: '2098-06-10' }])
    } finally {
      await pool.query('delete from elections where slug in ($1,$2)', [key, key + '-other'])
      await pool.query('delete from locations where slug in ($1,$2)', [key, key + '-other'])
      await pool.end()
    }
  },
)
