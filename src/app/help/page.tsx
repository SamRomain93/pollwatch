import type { Metadata } from 'next'
import Link from 'next/link'

import { Card, PageHeader, PageShell } from '@/components/ui'
import { ROLE_DESCRIPTION, ROLE_LABEL } from '@/lib/auth/capabilities'
import { getSessionUser } from '@/lib/auth/session'
import { getBrand } from '@/lib/brand'
import { telHref } from '@/lib/tel'
import { getFaq, type FaqRole } from '@/lib/faq'

export const metadata: Metadata = { title: 'Help' }

/**
 * Help that answers "what can I do here?" — which depends entirely on who is
 * asking, so the page is built from the reader's own role rather than being one
 * long document with sections most people should skip.
 *
 * Signed out, it shows the volunteer answers: that is who is reading, and every
 * one of those questions is about getting started.
 */
export default async function HelpPage() {
  const [user, brand] = await Promise.all([getSessionUser(), getBrand()])
  const role: FaqRole = resolveRole(user?.role)
  const faq = getFaq(brand)[role]

  return (
    <PageShell width="narrow">
      <PageHeader
        title="Help"
        eyebrow={user ? ROLE_LABEL[user.role] : undefined}
        lede={faq.intro}
      />

      {user && (
        <p className="mb-8 rounded-lg border border-line bg-surface-muted px-4 py-3 text-sm leading-relaxed text-muted">
          You are signed in as <span className="font-medium text-foreground">{user.username}</span>.{' '}
          {ROLE_DESCRIPTION[user.role]} The answers below are the ones for that access.
        </p>
      )}

      <div className="space-y-4">
        {faq.items.map((item) => (
          // <details> rather than a scripted accordion: it works before
          // JavaScript loads, it is keyboard and screen-reader accessible for
          // free, and the browser's own find-in-page can open it.
          <details
            key={item.q}
            className="group overflow-hidden rounded-xl border border-line bg-surface"
          >
            <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 px-4 py-4 text-base font-medium transition-colors hover:bg-surface-muted sm:px-5">
              <span>{item.q}</span>
              <span
                aria-hidden
                className="mt-1 shrink-0 text-subtle transition-transform group-open:rotate-180"
              >
                ▾
              </span>
            </summary>
            <p className="border-t border-line px-5 py-4 leading-relaxed text-muted">{item.a}</p>
          </details>
        ))}
      </div>

      <Card className="mt-10">
        <p className="font-medium">Still stuck?</p>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          Email{' '}
          <a href={`mailto:${brand.email}`} className="text-accent underline underline-offset-4">
            {brand.email}
          </a>{brand.phone && (<>{' '}or call{' '}
          <a href={telHref(brand.phone)} className="text-accent underline underline-offset-4">
            {brand.phone}
          </a></>)}{' '}
          and someone will get back to you. If your question is about what happens on the day rather
          than about this website, the{' '}
          <Link href="/instructions" className="text-accent underline underline-offset-4">
            {brand.term} instructions
          </Link>{' '}
          cover the rules and what to bring.
        </p>
      </Card>
    </PageShell>
  )
}

/** Anyone without an admin role — including signed-out visitors — reads the volunteer answers. */
function resolveRole(role: string | undefined): FaqRole {
  if (role === 'owner' || role === 'super' || role === 'captain') return role
  return 'volunteer'
}
