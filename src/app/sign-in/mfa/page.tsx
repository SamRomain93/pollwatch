import type { Metadata } from 'next'

import { PageHeader, PageShell } from '@/components/ui'
import { getPendingAdminMfa } from '@/lib/auth/session'

import { MfaForm } from './mfa-form'

export const metadata: Metadata = { title: 'Administrator two-factor sign-in' }

export default async function MfaPage() {
  const pending = await getPendingAdminMfa()
  return (
    <PageShell width="narrow">
      <PageHeader title="Administrator two-factor sign-in" />
      {/* Keep this action-state component mounted when its action replaces the
          challenge cookie with the session cookie and Next re-renders the page. */}
      <MfaForm pending={pending} />
    </PageShell>
  )
}
