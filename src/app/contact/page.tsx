import type { Metadata } from 'next'

import { Card, PageHeader, PageShell } from '@/components/ui'
import { getBrand } from '@/lib/brand'
import { telHref } from '@/lib/tel'
import { getContent } from '@/lib/content'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Contact' }

export default async function ContactPage() {
  const [lede, brand] = await Promise.all([getContent('contact.lede'), getBrand()])

  return (
    <PageShell width="narrow">
      <PageHeader title="Contact" lede={lede} />

      <Card>
        <p className="text-lg font-medium">{brand.name}</p>
        <p className="text-sm text-muted">{[brand.jurisdiction, brand.state].filter(Boolean).join(', ')}</p>
        <p className="mt-3 text-muted">
          Email:{' '}
          <a
            href={`mailto:${brand.email}`}
            className="inline-flex min-h-11 items-center text-accent underline underline-offset-4"
          >
            {brand.email}
          </a>
        </p>
        {brand.phone && (<p className="text-muted">
          Phone:{' '}
          <a
            href={telHref(brand.phone)}
            className="inline-flex min-h-11 items-center text-accent underline underline-offset-4"
          >
            {brand.phone}
          </a>
        </p>)}
      </Card>
    </PageShell>
  )
}
