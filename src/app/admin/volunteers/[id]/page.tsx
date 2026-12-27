import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'

import { PageHeader, PageShell } from '@/components/ui'
import { getVolunteerInScope } from '@/lib/admin/volunteers'
import { requireCapability } from '@/lib/auth/dal'
import { getPolicy } from '@/lib/policy'
import { CONTACT_FIELDS, intakeFormConfig, permitsCollection } from '@/lib/policy/model'

import { VolunteerForm } from '../volunteer-form'

export const metadata: Metadata = { title: 'Edit volunteer' }

export default async function EditVolunteerPage(props: PageProps<'/admin/volunteers/[id]'>) {
  const { id } = await props.params
  const ctx = await requireCapability('volunteers.write')
  const [volunteer, policy] = await Promise.all([getVolunteerInScope(ctx.scope, id), getPolicy()])

  // notFound() for out-of-scope as well as genuinely missing. A different
  // response for the two would let a captain probe ids to learn which
  // volunteers exist in a city they cannot see.
  if (!volunteer) notFound()

  const cities = ctx.scope.kind === 'regions' ? [...ctx.scope.cities] : null
  const values = { firstName: volunteer.firstName, lastName: volunteer.lastName, email: volunteer.email, ...Object.fromEntries(
    CONTACT_FIELDS.filter((key) => policy && policy.fields[key] !== 'hidden').map((key) => {
      const value = volunteer[key]
      return [key, typeof value === 'boolean' ? (value ? 'yes' : 'no') : value ?? '']
    }),
  ) }

  return (
    <PageShell>
      <nav aria-label="Breadcrumb" className="mb-6 text-sm">
        <Link href="/admin/volunteers" className="text-muted underline underline-offset-4">
          ← All volunteers
        </Link>
      </nav>

      <PageHeader
        title={`${volunteer.firstName} ${volunteer.lastName}`}
        lede="Correct a phone number, address or precinct. Bad contact details are the usual reason a reminder never arrives."
      />

      {policy && permitsCollection(policy) ? <VolunteerForm key={policy.revision} config={intakeFormConfig(policy)} volunteer={{ id: volunteer.id, emailLocked: true, values }} allowedCities={cities} /> : <p>Updates are paused until the owner completes and opens the intake policy.</p>}
    </PageShell>
  )
}
