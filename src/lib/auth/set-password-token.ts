import 'server-only'

import { and, eq, gt, inArray, isNull, or, sql } from 'drizzle-orm'

import { db } from '@/lib/db'
import { authTokens, sessions, users, volunteers } from '@/lib/db/schema'

import { hashToken } from './password'

/**
 * The single definition of "a link that lets someone set a password".
 *
 * Two purposes qualify, and keeping them separate matters:
 *
 *   password_reset  two hours, asked for seconds ago by someone who already has
 *                   an account.
 *   admin_invite    seven days, the only way into a brand-new admin account
 *                   whose stored hash is a literal '!' that no password matches.
 *
 * They are distinct rows so that superseding one does not silently cancel the
 * other, and so the page can describe the right expiry. But they redeem
 * identically, and this used to be written out separately in the page and in
 * the action — which is how invites came to be issued as admin_invite while
 * both redemption sites matched only password_reset. Every invited admin was
 * told their perfectly good link had expired.
 *
 * One function now, called by both, so the two cannot drift apart again.
 */
export const SET_PASSWORD_PURPOSES = ['password_reset', 'admin_invite'] as const

export type SetPasswordToken = {
  id: string
  userId: string | null
  volunteerId: string | null
  purpose: (typeof SET_PASSWORD_PURPOSES)[number]
  /** Whichever side the token belongs to — an invite has no volunteer record. */
  email: string | null
}

/**
 * Look up a token that is unused and unexpired, or null.
 *
 * Expiry is enforced here by `expiresAt`, not by which purpose it is, so the
 * differing lifetimes are honoured without either redemption site knowing about
 * them.
 */
export async function findSetPasswordToken(token: string): Promise<SetPasswordToken | null> {
  if (!token) return null

  // LEFT joins, not inner: an admin invite has no volunteer record and a
  // volunteer reset has no admin row, so an inner join on either side would
  // report a perfectly good link as expired.
  const [row] = await db
    .select({
      id: authTokens.id,
      userId: authTokens.userId,
      volunteerId: authTokens.volunteerId,
      purpose: authTokens.purpose,
      volunteerEmail: volunteers.email,
      adminEmail: users.email,
    })
    .from(authTokens)
    .leftJoin(volunteers, eq(volunteers.id, authTokens.volunteerId))
    .leftJoin(users, eq(users.id, authTokens.userId))
    .where(
      and(
        eq(authTokens.tokenHash, hashToken(token)),
        inArray(authTokens.purpose, SET_PASSWORD_PURPOSES),
        isNull(authTokens.usedAt),
        gt(authTokens.expiresAt, new Date()),
      ),
    )
    .limit(1)

  if (!row) return null

  return {
    id: row.id,
    userId: row.userId,
    volunteerId: row.volunteerId,
    purpose: row.purpose as SetPasswordToken['purpose'],
    email: row.volunteerEmail ?? row.adminEmail ?? null,
  }
}

/** A password link grants only a password change. Claim it in the same
 * transaction as the update and serialise with all other account auth writes. */
export async function redeemSetPasswordToken(record: SetPasswordToken, passwordHash: string) {
  const { userId, volunteerId } = record
  const account = userId ? eq(users.id, userId) : volunteerId ? eq(users.volunteerId, volunteerId) : null
  const subject = userId ? eq(authTokens.userId, userId) : volunteerId ? eq(authTokens.volunteerId, volunteerId) : null
  if (!account || !subject) return null
  return db.transaction(async (tx) => {
    const [locked] = await tx.select({ id: users.id, role: users.role, volunteerId: users.volunteerId })
      .from(users).where(and(eq(users.isActive, true), account)).for('update')
    if (!locked) return null

    const [claimed] = await tx.update(authTokens).set({ usedAt: sql`clock_timestamp()` })
      .where(and(eq(authTokens.id, record.id), eq(authTokens.purpose, record.purpose), subject,
        isNull(authTokens.usedAt), gt(authTokens.expiresAt, sql`clock_timestamp()`)))
      .returning({ id: authTokens.id })
    if (!claimed) return null

    // Invalidate sibling links, including an older admin invite after reset.
    // The password-change trigger also removes pending MFA proofs atomically.
    await tx.update(authTokens).set({ usedAt: sql`clock_timestamp()` })
      .where(and(isNull(authTokens.usedAt), inArray(authTokens.purpose, SET_PASSWORD_PURPOSES), or(
        eq(authTokens.userId, locked.id),
        locked.volunteerId ? eq(authTokens.volunteerId, locked.volunteerId) : undefined,
      )))
    await tx.update(users).set({ passwordHash }).where(eq(users.id, locked.id))
    await tx.delete(sessions).where(eq(sessions.userId, locked.id))
    return locked
  })
}
