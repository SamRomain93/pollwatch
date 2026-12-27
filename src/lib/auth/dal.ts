import 'server-only'

import { eq } from 'drizzle-orm'
import { redirect } from 'next/navigation'

import { db } from '@/lib/db'
import { captainScopes } from '@/lib/db/schema'

import {
  ROLE_SCOPE,
  isAdminRole,
  roleHas,
  type AdminRole,
  type Capability,
} from './capabilities'
import { getSessionUser, type SessionUser } from './session'

export type { SessionUser }
export { isAdminRole }

/**
 * How much of the county an admin can reach.
 *
 * There is deliberately no `null` member. The previous shape used `null` for
 * "unrestricted", which made the unrestricted case and the forgot-to-pass-it
 * case identical — and the second one silently returned the whole county.
 */
export type AdminScope =
  | { readonly kind: 'county' }
  | {
      readonly kind: 'regions'
      readonly cities: readonly string[]
      readonly locationIds: readonly string[]
      readonly precincts: readonly string[]
    }

export type AdminContext = {
  user: SessionUser
  role: AdminRole
  scope: AdminScope
  /**
   * A method rather than a precomputed set, which has a useful side effect:
   * it makes AdminContext non-serializable, so React refuses to pass a whole
   * context into a Client Component. Leaking scope to the browser becomes a
   * build error instead of a code review.
   */
  can(capability: Capability): boolean
}

/** Signed-in user or redirect to sign-in. Use in any page that requires a login. */
export async function requireUser(returnTo?: string): Promise<SessionUser> {
  const user = await getSessionUser()
  if (!user) {
    redirect(returnTo ? `/sign-in?next=${encodeURIComponent(returnTo)}` : '/sign-in')
  }
  return user
}

/** Signed-in user who has completed registration and can claim shifts. */
export async function requireVolunteer(
  returnTo?: string,
): Promise<SessionUser & { volunteerId: string }> {
  const user = await requireUser(returnTo)
  if (!user.volunteerId) {
    // An account with no volunteer record cannot hold a shift. /register is the
    // terminal destination — it handles "signed in, no profile yet". Sending
    // them to /admin instead (as this used to) loops forever for anyone who is
    // not an admin, and advertises an admin area to people who cannot open it.
    redirect('/register')
  }
  return user as SessionUser & { volunteerId: string }
}

async function loadRegions(userId: string) {
  const rows = await db
    .select({
      city: captainScopes.city,
      locationId: captainScopes.locationId,
      precinct: captainScopes.precinct,
    })
    .from(captainScopes)
    .where(eq(captainScopes.userId, userId))

  return {
    cities: rows.map((r) => r.city).filter((v): v is string => Boolean(v)),
    locationIds: rows.map((r) => r.locationId).filter((v): v is string => Boolean(v)),
    precincts: rows.map((r) => r.precinct).filter((v): v is string => Boolean(v)),
  }
}

/**
 * Admin context without redirecting — for Server Actions and Route Handlers,
 * which must return a result rather than bounce the browser to a sign-in page.
 *
 * Pass `preloaded` when the caller already has the session user, to avoid a
 * second lookup. Do NOT memoise `getSessionUser` itself: it re-reads the role
 * and scope on every request, which is what makes a demotion take effect
 * immediately rather than whenever a 30-day cookie happens to expire.
 */
export async function getAdminContext(preloaded?: SessionUser | null): Promise<AdminContext | null> {
  const user = preloaded !== undefined ? preloaded : await getSessionUser()
  if (!user || !isAdminRole(user.role)) return null

  const role = user.role
  const reach = ROLE_SCOPE[role]

  let scope: AdminScope
  if (reach === 'regions') {
    scope = { kind: 'regions', ...(await loadRegions(user.userId)) }
  } else if (reach === 'county') {
    scope = { kind: 'county' }
  } else {
    // No admin role maps to 'none' today, so this is unreachable. It stays as a
    // deny rather than a permissive default: if a future role is added to
    // ROLE_SCOPE without deciding what it can reach, it gets nothing.
    return null
  }

  return { user, role, scope, can: (capability) => roleHas(role, capability) }
}

export async function requireAdmin(): Promise<AdminContext> {
  const user = await requireUser('/admin')
  const context = await getAdminContext(user)
  if (!context) redirect('/my-shifts')
  return context
}

/**
 * Require a specific capability. Pages use this; Server Actions go through
 * `adminAction` in src/lib/admin/action.ts instead, which cannot redirect.
 */
export async function requireCapability(capability: Capability): Promise<AdminContext> {
  const context = await requireAdmin()
  if (!context.can(capability)) redirect('/admin')
  return context
}
