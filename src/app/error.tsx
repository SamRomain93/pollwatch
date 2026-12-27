'use client'

import { useEffect } from 'react'

import { Alert, Button, ButtonLink, PageHeader, PageShell } from '@/components/ui'
import { useBrandContact } from '@/lib/brand/contact-context'
import { telHref } from '@/lib/tel'

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  const contact = useBrandContact()
  useEffect(() => {
    console.error(error)
  }, [error])

  return (
    <PageShell width="narrow">
      <PageHeader
        title="Something went wrong"
        lede="This one is on us, not you. Try again — if it keeps happening, let us know."
      />

      <Alert tone="error">
        <p>
          If you were claiming a shift, check{' '}
          <a href="/my-shifts" className="underline underline-offset-4">
            My Shifts
          </a>{' '}
          before trying again, so you do not end up with a duplicate.
        </p>
        <p className="mt-3">
          Email{' '}
          <a href={`mailto:${contact.email}`} className="underline underline-offset-4">
            {contact.email}
          </a>{contact.phone && (<>{' '}or call{' '}
          <a href={telHref(contact.phone)} className="underline underline-offset-4">
            {contact.phone}
          </a></>)}
          {error.digest && (
            <>
              {' '}
              and mention reference <code className="font-mono text-xs">{error.digest}</code>
            </>
          )}
          .
        </p>
      </Alert>

      <div className="mt-6 flex flex-wrap gap-3">
        <Button onClick={reset}>Try again</Button>
        <ButtonLink href="/" variant="secondary">
          Go home
        </ButtonLink>
      </div>
    </PageShell>
  )
}
