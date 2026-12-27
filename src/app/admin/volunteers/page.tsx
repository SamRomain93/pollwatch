import type { Metadata } from 'next'

import { ButtonLink, EmptyState, PageHeader, PageShell } from '@/components/ui'
import { requireCapability } from '@/lib/auth/dal'
import { listVolunteers } from '@/lib/queries/admin'

import { RosterSearch } from './roster-search'
import { VolunteerRoster } from './volunteer-roster'

export const metadata: Metadata = { title: 'Volunteers' }

export default async function AdminVolunteersPage() {
  const { role, scope, can } = await requireCapability('volunteers.read')
  const rows = await listVolunteers(scope)
  const canEdit = can('volunteers.write')

  return (
    <PageShell>
      <PageHeader
        title="Volunteers"
        lede={
          role === 'captain'
            ? 'Volunteers in your assigned cities and precincts, plus anyone signed up at your locations.'
            : `${rows.length} registered ${rows.length === 1 ? 'volunteer' : 'volunteers'}. Columns are in the same order as the registration form.`
        }
        actions={
          <>
            {canEdit && scope.kind === 'county' && <ButtonLink href="/admin/volunteers/new">Add a volunteer</ButtonLink>}
            <ButtonLink href="/admin/export/volunteers" variant="secondary" prefetch={false}>
              Download Excel
            </ButtonLink>
            <ButtonLink href="/admin/export/volunteers?format=csv" variant="ghost" prefetch={false}>
              CSV
            </ButtonLink>
          </>
        }
      />

      <RosterSearch rows={rows.map(({ id, firstName, lastName, city, precinct, cellPhone, email, shiftCount }) =>
        ({ id, firstName, lastName, city, precinct, cellPhone, email, shiftCount }))} canEdit={canEdit} />

      {rows.length === 0 ? (
        <EmptyState title="No volunteers to show">
          Registrations appear here as soon as people submit the form.
        </EmptyState>
      ) : (
        <VolunteerRoster rows={rows} canEdit={canEdit} />
      )}

      <p className="mt-6 max-w-2xl text-sm text-subtle">
        Records can span elections until the organization’s retention policy removes them.
        Usernames are shown so you can identify an account when someone calls for help. Passwords
        are stored only as one-way hashes and cannot be displayed or exported by anyone, including
        administrators — to help a volunteer who is locked out, reset their password rather than
        looking it up.
      </p>
    </PageShell>
  )
}