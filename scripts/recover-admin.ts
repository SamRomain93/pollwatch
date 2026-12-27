import { and, eq, inArray, or } from 'drizzle-orm'
import { newPassword } from '../src/lib/auth/password-rules'
import { hashPassword } from '../src/lib/auth/password'
import { authTokens, users } from '../src/lib/db/schema'

/** Offline recovery only. Do not create, reactivate or promote an account. */
async function recover() {
  const [flag, username, ...extra] = process.argv.slice(2)
  const password = process.env.ADMIN_PASSWORD
  delete process.env.ADMIN_PASSWORD
  if (flag !== '--username' || !username || extra.length || !password ||
      !newPassword.safeParse(password).success) {
    throw new Error('Invalid recovery input')
  }
  // Require an explicit one-time secret, not a password left in .env.local.
  const { connect } = await import('./db')
  const { db, pool } = connect()
  try {
    const passwordHash = await hashPassword(password)
    await db.transaction(async (tx) => {
      // The account-change trigger revokes sessions and pending MFA challenges.
      const [user] = await tx.update(users).set({ passwordHash }).where(and(
        eq(users.username, username), eq(users.isActive, true), inArray(users.role, ['owner', 'super', 'captain']),
      )).returning({ id: users.id, volunteerId: users.volunteerId })
      if (!user) throw new Error('No active administrator')
      await tx.delete(authTokens).where(or(
        eq(authTokens.userId, user.id), user.volunteerId ? eq(authTokens.volunteerId, user.volunteerId) : undefined,
      ))
    })
  } finally {
    await pool.end()
  }
}

recover().then(() => console.log('Password changed. Existing sessions and reset links revoked. Role and MFA preserved.'))
  .catch(() => {
    console.error('Recovery failed. Check the active administrator, --username, ADMIN_PASSWORD and the database configuration.')
    process.exitCode = 1
  })
