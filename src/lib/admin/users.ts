import 'server-only'

import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm'

import { manageableRoles, type AdminRole, type Role } from '@/lib/auth/capabilities'
import { generateToken, hashToken } from '@/lib/auth/password'
import { db } from '@/lib/db'
import { authTokens, captainScopes, locations, sessions, users } from '@/lib/db/schema'

/**
 * Managing the people who manage the site.
 *
 * Two independent gates, and both are needed:
 *
 *   canAssignRole  bounds the role being GRANTED — a Super Admin may not mint
 *                  another Super Admin, so privilege only flows downward.
 *   manageableRoles bounds the account being ACTED ON — enforced here, in the
 *                  SQL WHERE clause, so the statement matches nothing when the
 *                  target outranks or equals the actor.
 *
 * Without the second, `users.manage` alone would let a Super Admin demote the
 * owner or deactivate a peer, because they genuinely hold the capability. The
 * rank filter is applied as `inArray(users.role, manageableRoles(actor))` rather
 * than as an `if`, so a forgotten branch cannot produce a successful write —
 * zero rows affected is the failure mode.
 */

/** Invite links are opened the next morning, not within the hour. */
const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000

export type AdminUserRow = {
  id: string
  username: string
  email: string | null
  role: Role
  isActive: boolean
  lastLoginAt: Date | null
  createdAt: Date
  hasPassword: boolean
  cities: string[]
  precincts: string[]
  locationIds: string[]
  /** True when this row may be acted on by the current actor. */
  manageable: boolean
}

export async function listUsers(actor: AdminRole, actorUserId: string): Promise<AdminUserRow[]> {
  const rows = await db
    .select({
      id: users.id,
      username: users.username,
      email: users.email,
      role: users.role,
      isActive: users.isActive,
      lastLoginAt: users.lastLoginAt,
      createdAt: users.createdAt,
      // An account created by an invite carries an unusable hash until the
      // person sets one. Never select the hash itself.
      hasPassword: sql<boolean>`${users.passwordHash} <> '!'`,
    })
    .from(users)
    .orderBy(asc(users.username))

  const scopeRows = await db
    .select({
      userId: captainScopes.userId,
      city: captainScopes.city,
      precinct: captainScopes.precinct,
      locationId: captainScopes.locationId,
    })
    .from(captainScopes)

  const allowed = new Set<string>(manageableRoles(actor))

  return rows.map((row) => {
    const mine = scopeRows.filter((s) => s.userId === row.id)
    return {
      ...row,
      cities: mine.map((s) => s.city).filter((v): v is string => Boolean(v)),
      precincts: mine.map((s) => s.precinct).filter((v): v is string => Boolean(v)),
      locationIds: mine.map((s) => s.locationId).filter((v): v is string => Boolean(v)),
      manageable: allowed.has(row.role) && row.id !== actorUserId,
    }
  })
}

export type ScopeGrant = { cities: string[]; precincts: string[]; locationIds: string[] }

/**
 * Replace a captain's regions wholesale.
 *
 * Captains can receive individual location or precinct grants instead of a whole city.
 */
export async function setUserScope(
  actor: AdminRole,
  actorUserId: string,
  targetId: string,
  grant: ScopeGrant,
): Promise<{ ok: boolean }> {
  return db.transaction(async (tx) => {
    const [target] = await tx
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          eq(users.id, targetId),
          ne(users.id, actorUserId),
          inArray(users.role, manageableRoles(actor)),
        ),
      )
      .limit(1)
    if (!target) return { ok: false }

    await tx.delete(captainScopes).where(eq(captainScopes.userId, targetId))

    const rows = [
      ...grant.cities.map((city) => ({ userId: targetId, city, locationId: null, precinct: null })),
      ...grant.precincts.map((precinct) => ({
        userId: targetId,
        city: null,
        locationId: null,
        precinct,
      })),
      ...grant.locationIds.map((locationId) => ({
        userId: targetId,
        city: null,
        locationId,
        precinct: null,
      })),
    ]
    if (rows.length > 0) await tx.insert(captainScopes).values(rows)
    return { ok: true }
  })
}

export async function setUserRole(
  actor: AdminRole,
  actorUserId: string,
  targetId: string,
  role: Role,
): Promise<{ ok: boolean; previous?: Role }> {
  return db.transaction(async (tx) => {
    const updated = await tx
      .update(users)
      .set({ role })
      .where(
        and(
          eq(users.id, targetId),
          // Never yourself: no self-promotion, and no locking yourself out.
          ne(users.id, actorUserId),
          inArray(users.role, manageableRoles(actor)),
        ),
      )
      .returning({ id: users.id })

    if (updated.length === 0) return { ok: false }

    // A role change alters what the account may reach, so old sessions go. The
    // session layer re-reads the role per request, making this belt-and-braces
    // rather than load-bearing — but it also forces a visible re-login, which is
    // the clearest possible signal to someone whose access just changed.
    await tx.delete(sessions).where(eq(sessions.userId, targetId))

    // A demoted captain keeps stale grants otherwise, which reappear if they are
    // ever promoted back.
    if (role !== 'captain') await tx.delete(captainScopes).where(eq(captainScopes.userId, targetId))

    return { ok: true }
  })
}

export async function setUserActive(
  actor: AdminRole,
  actorUserId: string,
  targetId: string,
  isActive: boolean,
): Promise<{ ok: boolean }> {
  return db.transaction(async (tx) => {
    const updated = await tx
      .update(users)
      .set({ isActive })
      .where(
        and(
          eq(users.id, targetId),
          ne(users.id, actorUserId),
          inArray(users.role, manageableRoles(actor)),
        ),
      )
      .returning({ id: users.id })

    if (updated.length === 0) return { ok: false }

    // Deactivation must end sessions in the same transaction. Otherwise a
    // 30-day cookie keeps working, and re-activating later would silently
    // restore every one of them.
    if (!isActive) await tx.delete(sessions).where(eq(sessions.userId, targetId))
    return { ok: true }
  })
}

export type InviteOutcome =
  | { ok: true; userId: string; token: string; username: string }
  | { ok: false; reason: 'denied' | 'username-taken' | 'email-taken' }

export async function inviteUser(
  actor: AdminRole,
  input: { username: string; email: string; role: Role },
): Promise<InviteOutcome> {
  const [existingName] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.username, input.username))
    .limit(1)
  if (existingName) return { ok: false, reason: 'username-taken' }

  const [existingEmail] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, input.email))
    .limit(1)
  if (existingEmail) return { ok: false, reason: 'email-taken' }

  return db.transaction(async (tx) => {
    const [user] = await tx
      .insert(users)
      .values({
        username: input.username,
        email: input.email,
        // Not a hash of anything — bcrypt never produces this, so it cannot be
        // matched by any password. The invite link is the only way in.
        passwordHash: '!',
        role: input.role,
        volunteerId: null,
      })
      .returning({ id: users.id, username: users.username })

    const token = generateToken()
    await tx.insert(authTokens).values({
      userId: user.id,
      tokenHash: hashToken(token),
      purpose: 'admin_invite',
      expiresAt: new Date(Date.now() + INVITE_TTL_MS),
    })

    return { ok: true as const, userId: user.id, token, username: user.username }
  })
}

export type ResendOutcome =
  | { ok: true; token: string; email: string; username: string; role: Role }
  | { ok: false; reason: 'denied' | 'no-email' }

export async function resendInvite(
  actor: AdminRole,
  actorUserId: string,
  targetId: string,
): Promise<ResendOutcome> {
  const [target] = await db
    .select({ id: users.id, username: users.username, email: users.email, role: users.role })
    .from(users)
    .where(
      and(
        eq(users.id, targetId),
        ne(users.id, actorUserId),
        inArray(users.role, manageableRoles(actor)),
      ),
    )
    .limit(1)

  if (!target) return { ok: false, reason: 'denied' }
  if (!target.email) return { ok: false, reason: 'no-email' }

  return db.transaction(async (tx) => {
    // Supersede any outstanding invite so only the newest link works.
    await tx
      .delete(authTokens)
      .where(and(eq(authTokens.userId, targetId), eq(authTokens.purpose, 'admin_invite')))

    const token = generateToken()
    await tx.insert(authTokens).values({
      userId: targetId,
      tokenHash: hashToken(token),
      purpose: 'admin_invite',
      expiresAt: new Date(Date.now() + INVITE_TTL_MS),
    })

    return {
      ok: true as const,
      token,
      email: target.email!,
      username: target.username,
      role: target.role,
    }
  })
}

/** Distinct cities that actually host a polling place — the scope editor's options. */
export async function listScopeCities(): Promise<string[]> {
  const rows = await db
    .selectDistinct({ city: locations.city })
    .from(locations)
    .orderBy(asc(locations.city))
  return rows.map((r) => r.city)
}

export async function listScopeLocations() {
  return db
    .select({
      id: locations.id,
      name: locations.name,
      city: locations.city,
      kind: locations.kind,
    })
    .from(locations)
    .orderBy(asc(locations.kind), asc(locations.city), asc(locations.name))
}
