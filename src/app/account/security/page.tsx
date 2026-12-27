import type { Metadata } from 'next'
import { redirect } from 'next/navigation'

import { Alert, Card, PageHeader, PageShell } from '@/components/ui'
import { isAdminRole, requireUser } from '@/lib/auth/dal'
import { getAdminSecurityStatus } from '@/lib/auth/session'

import { SecurityForm } from './security-form'

export const metadata: Metadata = { title: 'Account security' }

export default async function AccountSecurityPage() {
  const user = await requireUser('/account/security')
  if (!isAdminRole(user.role)) redirect('/my-shifts')
  const security = await getAdminSecurityStatus()
  if (security.status === 'unauthorized') redirect('/sign-in?next=%2Faccount%2Fsecurity')
  return (
    <PageShell width="narrow">
      <PageHeader title="Account security" lede="Manage administrator two-factor authentication and active sessions." />
      <Card>
        {security.status === 'ready' ? <div className="space-y-5">
          <Alert tone="info" title="Authenticator active">
            <p>{security.remainingCodes} unused recovery {security.remainingCodes === 1 ? 'code' : 'codes'} remain.</p>
            {!security.required && <p>New administrator enrollment is disabled for this installation. Your account remains protected.</p>}
          </Alert>
          <SecurityForm />
          <p className="text-sm text-muted">If you lose access to this authenticator, use a saved recovery code at your next sign-in to set up a replacement. A password reset does not remove two-factor authentication.</p>
        </div> : security.status === 'disabled' ? <Alert tone="warning" title="Two-factor enrollment disabled">
          Your site operator can enable two-factor sign-in for administrators in deployment configuration.
        </Alert> : <Alert tone="error" title="Two-factor status unavailable">
          Ask your site operator to check the two-factor configuration and database migrations.
        </Alert>}
      </Card>
    </PageShell>
  )
}
