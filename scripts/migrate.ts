import './local-env'
import { Pool } from 'pg'
import { buildPoolConfig, requireDatabaseUrl } from '../src/lib/db/connection-url'
import { initializeSchema, readJournal } from '../src/lib/installation/migrations'

// Maintenance command and release rehearsal: use exactly the same journal,
// lock, target checks and explicit upgrade permission as server startup.
async function main() {
  const journal = readJournal()
  const pool = new Pool({ ...buildPoolConfig(requireDatabaseUrl()), max: 1, connectionTimeoutMillis: 5000 })
  try {
    const client = await pool.connect()
    try {
      const status = await initializeSchema(client, journal, process.env.DATABASE_ALLOW_UPGRADE === '1')
      if (status.kind !== 'ready') {
        console.error(`ERROR: database migration stopped (${status.kind}). See docs/upgrading.md.`)
        process.exitCode = 1
        return
      }
      console.log(`Migration history verified: ${status.applied} entries; owner bootstrap ${status.bootstrap}.`)
    } finally {
      client.release()
    }
  } finally {
    await pool.end()
  }
}

main().catch((error) => {
  const code = typeof error?.code === 'string' && /^[A-Z0-9_]{2,32}$/.test(error.code) ? ` (${error.code})` : ''
  console.error(`ERROR: cannot load the journal or connect to the selected database${code}. Check docs/installation.md.`)
  process.exitCode = 1
})
