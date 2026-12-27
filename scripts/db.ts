import './local-env'
import { drizzle } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'
import { buildPoolConfig, requireDatabaseUrl } from '../src/lib/db/connection-url'
import * as schema from '../src/lib/db/schema'

export function connect(options: { requireLocal?: boolean } = {}) {
  const url = requireDatabaseUrl()
  if (options.requireLocal && !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname)) {
    throw new Error('This operation requires a local database. Check DATABASE_URL.')
  }
  const pool = new Pool(buildPoolConfig(url))
  return { db: drizzle(pool, { schema }), pool }
}
