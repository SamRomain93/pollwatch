import 'server-only'

import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'

import { buildPoolConfig, poolingWarning, requireDatabaseUrl } from './connection-url'
import * as schema from './schema'

type Database = NodePgDatabase<typeof schema>

// Serverless invocations reuse module scope between requests, and dev reloads
// re-evaluate it, so the pool is cached on globalThis rather than rebuilt.
const globalForDb = globalThis as unknown as {
  __pollwatcherPool?: Pool
  __pollwatcherDb?: Database
}

function connect(): Database {
  if (globalForDb.__pollwatcherDb) return globalForDb.__pollwatcherDb

  const url = requireDatabaseUrl()

  const warning = poolingWarning(url)
  if (warning) console.warn(`[pollwatcher] ${warning}`)

  const pool = globalForDb.__pollwatcherPool ?? new Pool(buildPoolConfig(url))

  const database = drizzle(pool, { schema })

  globalForDb.__pollwatcherPool = pool
  globalForDb.__pollwatcherDb = database

  return database
}

/**
 * The connection is opened on first *use*, not on import.
 *
 * `next build` imports every route module to collect page data. Connecting at
 * module scope would make the build itself require a live DATABASE_URL, so a
 * first deploy would fail before you ever got a chance to set one. Every route
 * here is request-rendered, so nothing actually queries at build time — this
 * proxy defers the connection (and the clear error message) to the first query.
 */
export const db = new Proxy({} as Database, {
  get(_target, property) {
    const database = connect() as unknown as Record<string | symbol, unknown>
    const value = database[property]
    return typeof value === 'function' ? value.bind(database) : value
  },
})

export { schema }
