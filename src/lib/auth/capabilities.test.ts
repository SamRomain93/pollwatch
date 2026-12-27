import { describe, expect, it } from 'vitest'

import {
  ADMIN_ROLES,
  ASSIGNABLE_ROLES,
  CAPABILITIES,
  ROLES,
  ROLE_CAPABILITIES,
  canAssignRole,
  isAdminRole,
  manageableRoles,
  outranks,
  roleHas,
} from './capabilities'

describe('the four ranks', () => {
  it('are exactly the database enum', () => {
    expect([...ROLES]).toEqual(['volunteer', 'captain', 'super', 'owner'])
  })

  it('treats only the top three as admins', () => {
    expect(isAdminRole('captain')).toBe(true)
    expect(isAdminRole('super')).toBe(true)
    expect(isAdminRole('owner')).toBe(true)
    expect(isAdminRole('volunteer')).toBe(false)
  })
})

describe('roleHas', () => {
  it('gives the owner site wording and the Super Admin not', () => {
    expect(roleHas('owner', 'content.edit')).toBe(true)
    expect(roleHas('super', 'content.edit')).toBe(false)
  })

  it('reserves scheduling setup and public wording for the owner', () => {
    for (const role of ROLES) expect(roleHas(role, 'setup.manage')).toBe(role === 'owner')
    const ownerCaps = ROLE_CAPABILITIES.owner.filter((c) => c !== 'content.edit' && c !== 'setup.manage')
    for (const cap of ownerCaps) expect(roleHas('super', cap)).toBe(true)
  })

  it('lets captains manage volunteers and shifts but not users or wording', () => {
    expect(roleHas('captain', 'volunteers.write')).toBe(true)
    expect(roleHas('captain', 'shifts.manage')).toBe(true)
    expect(roleHas('captain', 'users.manage')).toBe(false)
    expect(roleHas('captain', 'content.edit')).toBe(false)
    expect(roleHas('captain', 'audit.read')).toBe(false)
  })

  it('grants a volunteer nothing at all', () => {
    for (const cap of CAPABILITIES) expect(roleHas('volunteer', cap)).toBe(false)
  })

  it('fails closed on roles it does not recognise', () => {
    // 'rec' and 'city_captain' are the retired labels. A session or database row
    // still carrying one must grant nothing rather than fall through to a
    // default.
    for (const unknown of ['rec', 'city_captain', '', 'admin', 'OWNER']) {
      for (const cap of CAPABILITIES) expect(roleHas(unknown, cap)).toBe(false)
    }
  })
})

describe('privilege flows downward only', () => {
  it('never lets a Super Admin mint a peer or an owner', () => {
    expect(canAssignRole('super', 'super')).toBe(false)
    expect(canAssignRole('super', 'owner')).toBe(false)
    expect(canAssignRole('super', 'captain')).toBe(true)
    expect(canAssignRole('super', 'volunteer')).toBe(true)
  })

  it('never lets anyone assign owner, including the owner', () => {
    for (const actor of ADMIN_ROLES) {
      expect((ASSIGNABLE_ROLES[actor] as readonly string[]).includes('owner')).toBe(false)
    }
  })

  it('gives captains no user management at all', () => {
    expect(ASSIGNABLE_ROLES.captain).toEqual([])
  })
})

describe('outranks', () => {
  it('is strict — equal ranks cannot act on each other', () => {
    expect(outranks('super', 'super')).toBe(false)
    expect(outranks('owner', 'owner')).toBe(false)
    expect(outranks('captain', 'captain')).toBe(false)
  })

  it('stops a Super Admin acting on the owner', () => {
    expect(outranks('super', 'owner')).toBe(false)
    expect(outranks('owner', 'super')).toBe(true)
  })

  it('orders the ranks as the product describes them', () => {
    expect(outranks('owner', 'captain')).toBe(true)
    expect(outranks('super', 'captain')).toBe(true)
    expect(outranks('captain', 'volunteer')).toBe(true)
    expect(outranks('volunteer', 'captain')).toBe(false)
  })
})

describe('manageableRoles', () => {
  it('is what the SQL WHERE clause filters on', () => {
    expect(manageableRoles('owner')).toEqual(['volunteer', 'captain', 'super'])
    expect(manageableRoles('super')).toEqual(['volunteer', 'captain'])
    expect(manageableRoles('captain')).toEqual(['volunteer'])
  })

  it('never includes the actor’s own rank', () => {
    for (const actor of ADMIN_ROLES) expect(manageableRoles(actor)).not.toContain(actor)
  })
})
