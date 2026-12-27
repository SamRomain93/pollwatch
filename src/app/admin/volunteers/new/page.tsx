import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'

import { PageHeader, PageShell } from '@/components/ui'
import { requireCapability } from '@/lib/auth/dal'
import { getPolicy } from '@/lib/policy'
import { intakeFormConfig, permitsCollection } from '@/lib/policy/model'

import { VolunteerForm } from '../volunteer-form'

export const metadata: Metadata = { title: 'Add a volunteer' }

export default async function NewVolunteerPage() {
  const ctx = await requireCapability('volunteers.write')
  if (ctx.scope.kind !== 'county') notFound()
  const policy = await getPolicy()

  return (
    <PageShell>
      <nav aria-label="Breadcrumb" className="mb-6 text-sm">
        <Link href="/admin/volunteers" className="text-muted underline underline-offset-4">
          ← All volunteers
        </Link>
      </nav>

      <PageHeader
        title="Add a volunteer"
        lede="For someone who signed up on paper and will not use the website. They can still be given shifts, and will still get reminders by email."
      />

      {policy && permitsCollection(policy) ? <VolunteerForm key={policy.revision} config={intakeFormConfig(policy)} allowedCities={null} /> : <p>Paper signup is paused until the owner completes and opens the intake policy.</p>}
    </PageShell>
  )
}
