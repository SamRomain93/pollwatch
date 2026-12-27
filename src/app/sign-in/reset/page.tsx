import type { Metadata } from 'next'
import Link from 'next/link'

import { Card, PageHeader, PageShell } from '@/components/ui'
import { getBrand } from '@/lib/brand'
import { getPolicy } from '@/lib/policy'
import { permitsCollection, permitsMinimalInterest } from '@/lib/policy/model'
import { nextElection } from '@/lib/queries/elections'
import { telHref } from '@/lib/tel'

import { RequestResetForm } from './reset-forms'

export const metadata: Metadata = { title: 'Reset your password' }

export default async function ResetRequestPage() {
  const [brand, policy] = await Promise.all([getBrand(), getPolicy()])
  const registrationOpen = permitsCollection(policy) && Boolean(await nextElection().catch(() => null))
  const interestOpen = !registrationOpen && permitsMinimalInterest(policy)
  return (
    <PageShell width="narrow">
      <PageHeader
        title="Reset your password"
        lede="Enter the email address you registered with to request a password reset. If you never finished setting up your account, request a new activation link here instead."
      />

      <Card>
        <RequestResetForm email={brand.email} phone={brand.phone} />
      </Card>

      <div className="mt-8 space-y-3 text-sm text-muted">
        <p>
          Remembered it?{' '}
          <Link href="/sign-in" className="text-accent underline underline-offset-4">
            Sign in
          </Link>
          .
        </p>
        {(registrationOpen || interestOpen) && <p>
          Never registered?{' '}
          <Link href={registrationOpen ? '/register' : '/interest'} className="text-accent underline underline-offset-4">
            {registrationOpen ? `Start ${brand.term} registration` : `Join the ${brand.term} interest list`}
          </Link>
          .
        </p>}
        <p className="break-words">
          Still stuck? Email{' '}
          <a href={`mailto:${brand.email}`} className="text-accent underline underline-offset-4">
            {brand.email}
          </a>{brand.phone && (<>{' '}or call{' '}
          <a href={telHref(brand.phone)} className="text-accent underline underline-offset-4">
            {brand.phone}
          </a></>)}
          .
        </p>
      </div>
    </PageShell>
  )
}
