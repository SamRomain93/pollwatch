import type { Metadata } from 'next'

import { Alert, ButtonLink, Card, PageHeader, PageShell } from '@/components/ui'
import { findSetPasswordToken } from '@/lib/auth/set-password-token'

import { CompleteResetForm } from '../reset-forms'

export const metadata: Metadata = { title: 'Set your password' }

export default async function ResetConfirmPage(props: PageProps<'/sign-in/reset/confirm'>) {
  const params = await props.searchParams
  const token = typeof params.token === 'string' ? params.token : ''

  // Checked here only to decide what to render. The action re-validates before
  // changing anything, because a Server Action is a public endpoint.
  const record = await findSetPasswordToken(token)
  const email = record?.email ?? null
  const isInvite = record?.purpose === 'admin_invite'

  if (!record) {
    return (
      <PageShell width="narrow">
        <PageHeader title="This link is no longer valid" />
        <Alert tone="warning" title="Links can only be used once">
          <p>
            Reset links last two hours; invite links last seven days. Request a fresh one below — it
            takes a moment, and nothing about your account changes in the meantime. If you were
            invited as an administrator, entering the address the invite was sent to will send you a
            new link.
          </p>
        </Alert>
        <div className="mt-6 flex flex-wrap gap-3">
          <ButtonLink href="/sign-in/reset">Send me a new link</ButtonLink>
          <ButtonLink href="/sign-in" variant="secondary">
            Back to sign in
          </ButtonLink>
        </div>
      </PageShell>
    )
  }

  return (
    <PageShell width="narrow">
      <PageHeader
        title={isInvite ? 'Set your password' : 'Choose a new password'}
        lede={
          isInvite ? (
            <>
              Setting the password for <strong>{email}</strong>. Choose one you do not use anywhere
              else — this account can see volunteers&rsquo; contact details, dates of birth and home
              addresses.
            </>
          ) : (
            <>
              Resetting the password for <strong>{email}</strong>. Saving it will sign you out of any
              other device you are signed in on.
            </>
          )
        }
      />
      <Card>
        <CompleteResetForm token={token} />
      </Card>
    </PageShell>
  )
}
