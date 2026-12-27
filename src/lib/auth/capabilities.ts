import { userRole } from '@/lib/db/schema'

/**
 * Who may do what.
 *
 * Deliberately free of Next, React and the database connection so that CLI
 * scripts can import it. Offline recovery uses `scripts/recover-admin.ts`,
 * not the role-changing `scripts/create-admin.ts`.
 *
 * The previous model had a single `canEdit` boolean. It was read by nothing for
 * the whole life of the project, because a boolean has no name at the point of
 * enforcement: there was nothing to grep for and nothing to forget. Capabilities
 * are named strings for exactly that reason — `grep -rn "'shifts.manage'"`
 * returns the complete inventory of who grants it and where it is checked.
 */

/**
 * Sourced from the database enum rather than redeclared, so a role that exists
 * in one and not the other is a typecheck failure rather than a runtime
 * `22P02 invalid input value for enum user_role` surfacing as "Something went
 * wrong" inside a Server Action.
 */
export const ROLES = userRole.enumValues
export type Role = (typeof ROLES)[number]

export const ADMIN_ROLES = ['captain', 'super', 'owner'] as const satisfies readonly Role[]
export type AdminRole = (typeof ADMIN_ROLES)[number]

/**
 * Strict ordering, used to answer "may this actor act on that account?".
 *
 * Capabilities alone cannot answer it: `users.manage` is held by both super and
 * owner, so without a rank check a Super Admin could demote the owner, or two
 * supers could deactivate each other. Every user-management mutation requires
 * the actor to *strictly* outrank the target.
 */
export const ROLE_RANK = {
  volunteer: 0,
  captain: 1,
  super: 2,
  owner: 3,
} as const satisfies Record<Role, number>

export const CAPABILITIES = [
  /** Site wording and election setup are owner-only. */
  'content.edit',
  'setup.manage',
  /** Invite, change a role, set a captain's regions, deactivate. */
  'users.manage',
  /** Read the volunteer roster and export it. Carries DOB, address, phone. */
  'volunteers.read',
  /** Edit contact details in scope. Paper signup requires countywide access. */
  'volunteers.write',
  /** Assign someone to a slot, or release one, on their behalf. */
  'shifts.manage',
  /** Read the admin audit trail. */
  'audit.read',
] as const
export type Capability = (typeof CAPABILITIES)[number]

const CAPTAIN = ['volunteers.read', 'volunteers.write', 'shifts.manage'] as const
const SUPER = [...CAPTAIN, 'users.manage', 'audit.read'] as const
/** The product rule, encoded exactly once: owner is Super Admin plus site wording and setup. */
const OWNER = [...SUPER, 'content.edit', 'setup.manage'] as const

export const ROLE_CAPABILITIES = {
  volunteer: [],
  captain: CAPTAIN,
  super: SUPER,
  owner: OWNER,
} as const satisfies Record<Role, readonly Capability[]>

/**
 * How much of the county a role sees. Declared per role so that adding a role
 * without deciding this is a compile error — an unanswered scope question is
 * how an accidental county-wide grant happens.
 */
export const ROLE_SCOPE = {
  volunteer: 'none',
  captain: 'regions',
  super: 'county',
  owner: 'county',
} as const satisfies Record<Role, 'none' | 'regions' | 'county'>

export const ROLE_LABEL = {
  volunteer: 'Volunteer',
  captain: 'Captain',
  super: 'Super Admin',
  owner: 'Owner',
} as const satisfies Record<Role, string>

export const ROLE_DESCRIPTION = {
  volunteer: 'Signs up for their own shifts.',
  captain: 'Manages volunteers and shifts in their assigned cities only.',
  super: 'Manages people and coverage, not election setup or site wording.',
  owner: 'Full access, including setup and site wording. There is exactly one.',
} as const satisfies Record<Role, string>

/**
 * Fails closed. An unrecognised role string — a row written by a newer deploy
 * than the one serving this request — grants nothing.
 */
export function roleHas(role: string, capability: Capability): boolean {
  const granted = (ROLE_CAPABILITIES as Record<string, readonly Capability[]>)[role]
  return granted !== undefined && granted.includes(capability)
}

export function isRole(value: string): value is Role {
  return (ROLES as readonly string[]).includes(value)
}

export function isAdminRole(role: string): role is AdminRole {
  return (ADMIN_ROLES as readonly string[]).includes(role)
}

/**
 * Which roles an actor may hand out.
 *
 * A Super Admin may not mint another Super Admin or an owner — privilege can
 * only ever flow downward, so no account can be used to manufacture a peer that
 * then acts on the original. `owner` appears in no list at all: the database
 * permits exactly one, and promotion is a deliberate CLI act
 * (`npm run admin:promote-owner`), not a dropdown.
 *
 * This bounds the role being granted. It does NOT bound the target — that is
 * ROLE_RANK's job, and both checks are required.
 */
export const ASSIGNABLE_ROLES = {
  owner: ['volunteer', 'captain', 'super'],
  super: ['volunteer', 'captain'],
  captain: [],
} as const satisfies Record<AdminRole, readonly Role[]>

export function canAssignRole(actor: AdminRole, target: Role): boolean {
  return (ASSIGNABLE_ROLES[actor] as readonly Role[]).includes(target)
}

/**
 * True when `actor` strictly outranks `target`. Equal ranks are false on
 * purpose: two Super Admins must not be able to act on each other.
 */
export function outranks(actor: Role, target: Role): boolean {
  return ROLE_RANK[actor] > ROLE_RANK[target]
}

/** Roles a given actor may act upon at all — the SQL filter for user management. */
export function manageableRoles(actor: AdminRole): Role[] {
  return ROLES.filter((r) => ROLE_RANK[r] < ROLE_RANK[actor])
}
