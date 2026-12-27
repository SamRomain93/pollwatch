import { and, eq, gt, isNull } from 'drizzle-orm'
import type { Metadata } from 'next'
import Link from 'next/link'

import { Alert, ButtonLink, Card, PageHeader, PageShell } from '@/components/ui'
import { hashToken } from '@/lib/auth/password'
import { db } from '@/lib/db'
import { authTokens, volunteers } from '@/lib/db/schema'

import { ActivateForm } from './activate-form'

export const metadata: Metadata = { title: 'Create your account' }

export default async function ActivatePage(props: PageProps<'/sign-in/activate'>) {
  const params = await props.searchParams
  const token = typeof params.token === 'string' ? params.token : ''

  const record = token
    ? await db
        .select({
          firstName: volunteers.firstName,
          lastName: volunteers.lastName,
          email: volunteers.email,
        })
        .from(authTokens)
        .innerJoin(volunteers, eq(volunteers.id, authTokens.volunteerId))
        .where(
          and(
            eq(authTokens.tokenHash, hashToken(token)),
            eq(authTokens.purpose, 'confirm_email'),
            isNull(authTokens.usedAt),
            gt(authTokens.expiresAt, new Date()),
          ),
        )
        .limit(1)
        .then((rows) => rows[0])
    : undefined

  if (!record) {
    return (
      <PageShell width="narrow">
        <PageHeader title="This link is no longer valid" />
        <Alert tone="warning" title="The confirmation link expired or has already been used">
          <p>
            Confirmation links are good for 7 days and can only be used once. Submit the
            registration form again and we will email you a new one — your information is already
            saved, so it only takes a moment.
          </p>
        </Alert>
        <div className="mt-6 flex flex-wrap gap-3">
          <ButtonLink href="/register">Send me a new link</ButtonLink>
          <ButtonLink href="/sign-in" variant="secondary">
            I already have an account
          </ButtonLink>
        </div>
      </PageShell>
    )
  }

  const suggestion = `${record.firstName}.${record.lastName}`
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '')
    .slice(0, 32)

  return (
    <PageShell width="narrow">
      <PageHeader
        eyebrow="Step 2 of 3"
        title="Create your account"
        lede={
          <>
            Email confirmed for <strong>{record.email}</strong>. Choose a username and password —
            you will use these every time you sign up for or check a shift.
          </>
        }
      />

      <Card>
        <ActivateForm token={token} suggestion={suggestion} />
      </Card>

      <p className="mt-6 text-sm text-muted">
        Already set this up?{' '}
        <Link href="/sign-in" className="text-accent underline underline-offset-4">
          Sign in instead
        </Link>
        .
      </p>
    </PageShell>
  )
}
