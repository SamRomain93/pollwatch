/**
 * Invite an admin. They set their own password; nobody else ever sees it.
 *
 *   DATABASE_URL=... npx tsx scripts/invite-admin.ts \
 *     --username demo-admin --email demo-admin@example.com --role super
 *
 * Creates the account with an unusable random password and emails a link to
 * choose a real one. Preferable to `admin:create` for a person other than
 * yourself: a password you pick has to be transmitted to them somehow, and
 * whatever channel you use — chat, SMS, a sticky note — becomes a place an
 * administrator's credentials are sitting in plain text.
 *
 * Re-running for an existing username re-sends the invite without disturbing
 * their current password, so it doubles as "resend the invite".
 */

import { and, eq } from 'drizzle-orm'

import { captainScopes, authTokens, locations, users } from '../src/lib/db/schema'
import { connect } from './db'

// 'owner' is deliberately absent: there is exactly one, the database enforces
// it with a unique index, and minting one belongs nowhere near a flag you can
// typo. Promote with `npm run admin:promote-owner`.
const VALID_ROLES = ['super', 'captain'] as const
const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000

type Args = {
  username?: string
  email?: string
  role?: string
  city: string[]
  precinct: string[]
  siteUrl?: string
}

function parseArgs(argv: string[]): Args {
  const args: Args = { city: [], precinct: [] }
  for (let i = 0; i < argv.length; i += 1) {
    const value = argv[i + 1]
    switch (argv[i]) {
      case '--username': args.username = value?.toLowerCase(); i++; break
      case '--email': args.email = value?.toLowerCase(); i++; break
      case '--role': args.role = value; i++; break
      case '--city': if (value) args.city.push(value); i++; break
      case '--precinct': if (value) args.precinct.push(value); i++; break
      case '--site-url': args.siteUrl = value; i++; break
    }
  }
  return args
}

async function main() {
  const args = parseArgs(process.argv.slice(2))

  if (!args.username || !args.email || !args.role) {
    console.error('Usage: --username <name> --email <address> --role <super|captain>')
    console.error('       [--city <City>]... [--precinct <n>]... [--site-url https://...]')
    process.exit(1)
  }
  if (!(VALID_ROLES as readonly string[]).includes(args.role)) {
    console.error(`Invalid role "${args.role}". Expected one of: ${VALID_ROLES.join(', ')}`)
    process.exit(1)
  }

  const { generateToken, hashPassword, hashToken } = await import('../src/lib/auth/password')
  const { sendEmail } = await import('../src/lib/notify/email')
  const { adminInviteEmail } = await import('../src/lib/notify/templates')

  const configured = args.siteUrl ?? process.env.SITE_URL
  if (!configured) throw new Error('Set SITE_URL to the intended site origin before inviting users.')
  const site = new URL(configured)
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(site.hostname)
  if ((site.protocol !== 'https:' && !(local && site.protocol === 'http:')) ||
      site.username || site.password || site.search || site.hash || site.pathname !== '/') {
    throw new Error('Use an HTTPS origin or local development origin.')
  }
  const siteUrl = site.origin
  process.env.SITE_URL = siteUrl
  const { db, pool } = connect()
  const role = args.role as (typeof VALID_ROLES)[number]

  try {
    // A long random password nobody knows. The invite link is the only way in,
    // so the account is unusable until they set one themselves.
    const unusable = await hashPassword(generateToken(48))

    const [user] = await db
      .insert(users)
      .values({ username: args.username, email: args.email, passwordHash: unusable, role, volunteerId: null })
      .onConflictDoUpdate({
        target: users.username,
        // Deliberately does NOT touch passwordHash — re-inviting an existing
        // admin must not lock them out of an account they already use.
        set: { email: args.email, role, isActive: true },
      })
      .returning({ id: users.id, username: users.username, role: users.role })

    console.log(`✓ ${user.username} (${user.role}) — ${args.email}`)

    if (role === 'captain') {
      await db.delete(captainScopes).where(eq(captainScopes.userId, user.id))
      const known = new Set(
        (await db.selectDistinct({ city: locations.city }).from(locations)).map((r) => r.city),
      )
      for (const city of args.city) {
        if (!known.has(city)) console.warn(`  ! "${city}" matches no location city`)
      }
      const rows = [
        ...args.city.map((city) => ({ userId: user.id, city, locationId: null, precinct: null })),
        ...args.precinct.map((precinct) => ({ userId: user.id, city: null, locationId: null, precinct })),
      ]
      if (rows.length === 0) {
        console.warn('  ! No --city or --precinct given; this captain can see nothing until scoped.')
      } else {
        await db.insert(captainScopes).values(rows)
        console.log(`  scope: ${[...args.city, ...args.precinct].join(', ')}`)
      }
    }

    await db
      .delete(authTokens)
      .where(and(eq(authTokens.userId, user.id), eq(authTokens.purpose, 'password_reset')))

    const token = generateToken()
    await db.insert(authTokens).values({
      userId: user.id,
      tokenHash: hashToken(token),
      purpose: 'password_reset',
      expiresAt: new Date(Date.now() + INVITE_TTL_MS),
    })

    const result = await sendEmail(
      adminInviteEmail({
        to: args.email,
        username: user.username,
        role: user.role,
        setPasswordUrl: `${siteUrl}/sign-in/reset/confirm?token=${token}`,
      }),
    )

    console.log(
      result.ok
        ? `  invite emailed to ${args.email} (link valid 7 days)`
        : `  ! invite email FAILED: ${result.error}`,
    )
    if (!result.ok) {
      console.error('  The account exists but has no usable password. Re-run once email works.')
      process.exitCode = 1
    }
  } finally {
    await pool.end()
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
