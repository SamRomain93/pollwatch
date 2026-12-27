import type { Metadata } from 'next'

import { PageHeader, PageShell } from '@/components/ui'
import { listScopeCities, listScopeLocations, listUsers } from '@/lib/admin/users'
import { ASSIGNABLE_ROLES } from '@/lib/auth/capabilities'
import { requireCapability } from '@/lib/auth/dal'

import { PeopleManager } from './people-manager'

export const metadata: Metadata = { title: 'People' }

export default async function AdminUsersPage() {
  const ctx = await requireCapability('users.manage')

  const [people, cities, locations] = await Promise.all([
    listUsers(ctx.role, ctx.user.userId),
    listScopeCities(),
    listScopeLocations(),
  ])

  return (
    <PageShell>
      <PageHeader
        title="People"
        lede="Who can sign in, what they can reach, and which parts of the county they cover."
      />

      <PeopleManager
        people={people}
        cities={cities}
        locations={locations}
        assignableRoles={[...ASSIGNABLE_ROLES[ctx.role]]}
        actorUserId={ctx.user.userId}
      />
    </PageShell>
  )
}
