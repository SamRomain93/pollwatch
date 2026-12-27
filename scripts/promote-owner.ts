/**
 * Promote one account to owner.
 *
 *   npm run admin:promote-owner -- --username demo-admin
 *
 * Deliberately a CLI act rather than a dropdown in the admin UI. There is
 * exactly one owner — the database enforces it with a unique index — and the
 * role controls election setup and site wording. Transferring it should
 * require access to the deployment, not a session.
 *
 * The previous owner is demoted to super in the same transaction, because the
 * unique index would reject two.
 */
import { eq } from 'drizzle-orm'

import { users } from '../src/lib/db/schema'

import { connect } from './db'

type Args = { username?: string }

function parseArgs(argv: string[]): Args {
  const args: Args = {}
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--username') {
      args.username = argv[i + 1]
      i++
    }
  }
  return args
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (!args.username) {
    console.error('Usage: npm run admin:promote-owner -- --username <name>')
    process.exit(1)
  }

  const { db, pool } = connect()

  try {
    const [target] = await db
      .select({ id: users.id, username: users.username, role: users.role })
      .from(users)
      .where(eq(users.username, args.username))
      .limit(1)

    if (!target) {
      console.error(`No account named "${args.username}".`)
      process.exit(1)
    }

    if (target.role === 'owner') {
      console.log(`${target.username} is already the owner.`)
      return
    }

    await db.transaction(async (tx) => {
      const [previous] = await tx
        .select({ id: users.id, username: users.username })
        .from(users)
        .where(eq(users.role, 'owner'))
        .limit(1)

      if (previous) {
        await tx.update(users).set({ role: 'super' }).where(eq(users.id, previous.id))
        console.log(`  ${previous.username}: owner → super`)
      }

      await tx.update(users).set({ role: 'owner' }).where(eq(users.id, target.id))
      console.log(`  ${target.username}: ${target.role} → owner`)
    })

    console.log('Done.')
  } finally {
    await pool.end()
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
