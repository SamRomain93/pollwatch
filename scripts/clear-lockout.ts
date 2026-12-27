/**
 * Release someone who has locked themselves out.
 *
 *   DATABASE_URL=postgres://... npx tsx scripts/clear-lockout.ts --username demo-admin
 *   DATABASE_URL=postgres://... npx tsx scripts/clear-lockout.ts --email jane@example.com
 *
 * Lockouts expire on their own within the window (15 minutes for sign-in), so
 * this is only needed when someone cannot wait — a captain locked out of the
 * admin panel on election morning, say.
 *
 * With no arguments it lists who is currently rate limited.
 */

import { and, desc, eq, gt, sql } from 'drizzle-orm'

import { authAttempts } from '../src/lib/db/schema'
import { connect } from './db'

function parseArgs(argv: string[]): { identifier?: string } {
  for (let i = 0; i < argv.length; i += 1) {
    if ((argv[i] === '--username' || argv[i] === '--email') && argv[i + 1]) {
      return { identifier: argv[i + 1].toLowerCase() }
    }
  }
  return {}
}

async function main() {
  const { identifier } = parseArgs(process.argv.slice(2))
  const { db, pool } = connect()

  try {
    if (!identifier) {
      const since = new Date(Date.now() - 60 * 60 * 1000)
      const rows = await db
        .select({
          kind: authAttempts.kind,
          identifier: authAttempts.identifier,
          failures: sql<number>`count(*)::int`,
          latest: sql<Date>`max(${authAttempts.createdAt})`,
        })
        .from(authAttempts)
        .where(and(eq(authAttempts.succeeded, false), gt(authAttempts.createdAt, since)))
        .groupBy(authAttempts.kind, authAttempts.identifier)
        .orderBy(desc(sql`count(*)`))
        .limit(25)

      if (rows.length === 0) {
        console.log('No failed attempts in the last hour.')
      } else {
        console.log('Failed attempts in the last hour:\n')
        for (const row of rows) {
          console.log(
            `  ${String(row.failures).padStart(4)}  ${row.kind.padEnd(9)}  ${row.identifier ?? '(none)'}`,
          )
        }
        console.log('\nClear one with: --username <name>   or   --email <address>')
      }
      return
    }

    const deleted = await db
      .delete(authAttempts)
      .where(eq(authAttempts.identifier, identifier))
      .returning({ id: authAttempts.id })

    console.log(
      deleted.length === 0
        ? `Nothing to clear for "${identifier}" — they are not rate limited.`
        : `Cleared ${deleted.length} recorded attempt(s) for "${identifier}". They can sign in immediately.`,
    )
  } finally {
    await pool.end()
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
