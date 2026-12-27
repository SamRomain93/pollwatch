import type { Metadata } from 'next'
import Link from 'next/link'
import { redirect } from 'next/navigation'

import { Alert, Card, PageHeader, PageShell } from '@/components/ui'
import { getSessionUser } from '@/lib/auth/session'
import { getPolicy } from '@/lib/policy'
import { permitsCollection, permitsMinimalInterest } from '@/lib/policy/model'
import { nextElection } from '@/lib/queries/elections'

import { SignInForm } from './sign-in-form'

export const metadata: Metadata = { title: 'Sign In' }

export default async function SignInPage(props: PageProps<'/sign-in'>) {
  const user = await getSessionUser()
  if (user) redirect('/my-shifts')

  const policy = await getPolicy()
  const registrationOpen = permitsCollection(policy) && Boolean(await nextElection().catch(() => null))
  const interestOpen = !registrationOpen && permitsMinimalInterest(policy)

  const params = await props.searchParams
  const next = typeof params.next === 'string' ? params.next : undefined

  return (
    <PageShell width="narrow">
      <PageHeader
        title="Sign in"
        lede="Use the username and password you chose when setting up your account."
      />

      {params.passwordSet === '1' && <div className="mb-5">
        <Alert tone="info" title="Password set">Sign in with your new password to continue.</Alert>
      </div>}
      {params.signedOut === '1' && <div className="mb-5">
        <Alert tone="info" title="Signed out on all devices">Administrator sessions and pending sign-ins were revoked.</Alert>
      </div>}
      <Card>
        <SignInForm next={next} />
      </Card>

      <div className="mt-8 space-y-4 text-sm text-muted">
        <Alert tone="info" title="Registered but never set a password?">
          Open the confirmation email we sent you and follow the link. That is where you choose
          your username and password.{' '}
          {registrationOpen ? <>
            If you cannot find it,{' '}
            <Link href="/register" className="text-accent underline underline-offset-4">
              submit the registration form again
            </Link>{' '}
            and we will send a fresh link.
          </> : <>
            If you cannot find it,{' '}
            <Link href="/contact" className="text-accent underline underline-offset-4">contact the organizer for help</Link>.
            {interestOpen && ' The next-cycle interest list does not create an account or send a confirmation link.'}
          </>}
        </Alert>

        {(registrationOpen || interestOpen) && <p>
          <Link
            href={registrationOpen ? '/register' : '/interest'}
            className="inline-flex min-h-12 items-center text-base font-medium text-accent underline underline-offset-4"
          >
            {registrationOpen ? 'Not registered yet? Register to volunteer' : 'New here? Join the next-cycle interest list'}
          </Link>
        </p>}
        <p>
          <Link
            href="/sign-in/reset"
            className="inline-flex min-h-12 items-center text-base font-medium text-accent underline underline-offset-4"
          >
            Forgot your password?
          </Link>
          <span className="mt-1 block text-base text-muted">
            We will email you a reset link, and remind you of your username.
          </span>
        </p>
      </div>
    </PageShell>
  )
}
