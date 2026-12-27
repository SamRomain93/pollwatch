/**
 * Bootstrap an administrator locally. Supply ADMIN_PASSWORD through the environment,
 * not on the command line. Existing usernames are updated, including their password.
 *   npm run admin:create -- --username demo-admin --role super
 * Use the owner promotion command separately. Give captains a scope.
 */
import { eq } from 'drizzle-orm'

import { captainScopes, locations, users } from '../src/lib/db/schema'
import { newPassword, passwordHint } from '../src/lib/auth/password-rules'
import { connect } from './db'

type Args = { username?: string; role?: string; password?: string; city: string[]; precinct: string[] }

function parseArgs(argv: string[]): Args {
  const args: Args = { city: [], precinct: [] }
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i]
    const value = argv[i + 1]
    if (!flag.startsWith('--')) continue
    switch (flag) {
      case '--username':
        args.username = value?.toLowerCase()
        i++
        break
      case '--role':
        args.role = value
        i++
        break
      case '--password':
        args.password = value
        i++
        break
      case '--city':
        if (value) args.city.push(value)
        i++
        break
      case '--precinct':
        if (value) args.precinct.push(value)
        i++
        break
    }
  }
  return args
}

// 'owner' is deliberately absent: there is exactly one, the database enforces
// it with a unique index, and minting one belongs nowhere near a flag you can
// typo. Promote with `npm run admin:promote-owner`.
const VALID_ROLES = ['super', 'captain'] as const

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const password = args.password ?? process.env.ADMIN_PASSWORD

  if (!args.username || !args.role || !password) {
    console.error('Usage: --username <name> --role <super|captain> [--password <pw>]')
    console.error('       (or set ADMIN_PASSWORD instead of --password)')
    process.exit(1)
  }
  if (!(VALID_ROLES as readonly string[]).includes(args.role)) {
    console.error(`Invalid role "${args.role}". Expected one of: ${VALID_ROLES.join(', ')}`)
    process.exit(1)
  }
  if (!newPassword.safeParse(password).success) {
    console.error(passwordHint)
    process.exit(1)
  }

  // Imported lazily: bcryptjs is only needed once the arguments validate.
  const { hashPassword } = await import('../src/lib/auth/password')
  const { db, pool } = connect()

  try {
    const passwordHash = await hashPassword(password)
    const role = args.role as (typeof VALID_ROLES)[number]

    const [user] = await db
      .insert(users)
      .values({ username: args.username, passwordHash, role, volunteerId: null })
      .onConflictDoUpdate({
        target: users.username,
        set: { passwordHash, role, isActive: true },
      })
      .returning({ id: users.id, username: users.username, role: users.role })

    console.log(`✓ ${user.username} (${user.role})`)

    if (role === 'captain') {
      await db.delete(captainScopes).where(eq(captainScopes.userId, user.id))

      const knownCities = new Set(
        (await db.selectDistinct({ city: locations.city }).from(locations)).map((r) => r.city),
      )
      for (const city of args.city) {
        if (!knownCities.has(city)) {
          console.warn(`  ! "${city}" does not match any location city — captain will see nothing for it`)
        }
      }

      const rows = [
        ...args.city.map((city) => ({ userId: user.id, city, locationId: null, precinct: null })),
        ...args.precinct.map((precinct) => ({
          userId: user.id,
          city: null,
          locationId: null,
          precinct,
        })),
      ]

      if (rows.length === 0) {
        console.warn('  ! No --city or --precinct given. This captain can see nothing until scoped.')
      } else {
        await db.insert(captainScopes).values(rows)
        console.log(`  scope: ${args.city.join(', ') || '—'}${args.precinct.length ? ` | precincts ${args.precinct.join(', ')}` : ''}`)
      }
    }
  } finally {
    await pool.end()
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
