import { it, expect } from 'vitest'
import { destinations } from './navigation'
import { roleHas, type Role } from '../auth/capabilities'
const hrefs = (role: Role) =>
  destinations((c) => roleHas(role, c)).flatMap((g) => g.links.map((l) => l.href))
it('never offers privileged tools to captains', () => {
  expect(hrefs('captain').sort()).toEqual([
    '/account/security',
    '/admin',
    '/admin/coverage',
    '/admin/volunteers',
  ])
})
it('separates record managers from the configuration owner', () => {
  const staff = hrefs('super'),
    owner = hrefs('owner')
  for (const area of ['command', 'crew', 'users', 'interests', 'audit', 'designation'])
    expect(staff).toContain('/admin/' + area)
  for (const area of [
    'setup',
    'health',
    'policy',
    'brand',
    'integrations',
    'retention',
    'schedule',
  ]) {
    expect(staff).not.toContain('/admin/' + area)
    expect(owner).toContain('/admin/' + area)
  }
  expect(new Set(owner).size).toBe(owner.length)
})
