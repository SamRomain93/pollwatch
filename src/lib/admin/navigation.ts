import type { Capability } from '@/lib/auth/capabilities'

type Destination = { label: string; href: string; capability: Capability | null }
export type Section = { title: string; links: Destination[] }
const groups: Section[] = [
  {
    title: 'Election day',
    links: [
      { href: '/admin', label: 'Overview', capability: null },
      { href: '/admin/command', label: 'Command center', capability: 'users.manage' },
      { href: '/admin/coverage', label: 'Coverage', capability: 'shifts.manage' },
    ],
  },
  {
    title: 'Volunteers',
    links: [
      { href: '/admin/volunteers', label: 'Volunteer roster', capability: 'volunteers.read' },
      { href: '/admin/crew', label: 'Invitations & attendance', capability: 'users.manage' },
      { href: '/admin/interests', label: 'Interest list', capability: 'users.manage' },
      { href: '/admin/designation', label: 'Designation forms', capability: 'users.manage' },
    ],
  },
  {
    title: 'Organization',
    links: [
      { href: '/admin/health', label: 'Setup checklist', capability: 'setup.manage' },
      { href: '/admin/brand', label: 'Brand & messages', capability: 'setup.manage' },
      { href: '/admin/policy', label: 'Registration & privacy', capability: 'setup.manage' },
      { href: '/admin/content', label: 'Site wording', capability: 'content.edit' },
      { href: '/admin/setup', label: 'Import an election', capability: 'setup.manage' },
      { href: '/admin/schedule', label: 'Schedules & sites', capability: 'setup.manage' },
    ],
  },
  {
    title: 'Administration',
    links: [
      { href: '/account/security', label: 'Two-factor authentication', capability: null },
      { href: '/admin/users', label: 'People & access', capability: 'users.manage' },
      { href: '/admin/audit', label: 'Activity log', capability: 'audit.read' },
      { href: '/admin/retention', label: 'Retention & deletion', capability: 'setup.manage' },
      { href: '/admin/integrations', label: 'Integrations', capability: 'setup.manage' },
    ],
  },
]

// Navigation is only presentation. Each page, action and export checks separately.
export function destinations(can: (c: Capability) => boolean) {
  return groups
    .map((g) => ({
      title: g.title,
      links: g.links.filter((d) => !d.capability || can(d.capability)),
    }))
    .filter((g) => g.links.length)
}
