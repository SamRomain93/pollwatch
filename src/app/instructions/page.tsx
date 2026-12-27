import type { Metadata } from 'next'

import { PageHeader, PageShell } from '@/components/ui'
import { getBrand } from '@/lib/brand'
import { Training } from '@/lib/brand/training'
import { telHref } from '@/lib/tel'
import { getContent } from '@/lib/content'
import { Markdown } from '@/lib/markdown'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Instructions' }

export default async function InstructionsPage() {
  // Owner-editable, falling back to the repo file when nothing has been saved.
  const [source, brand] = await Promise.all([getContent('instructions.body'), getBrand()])
  const term = brand.term.charAt(0).toUpperCase() + brand.term.slice(1)

  // The file's own H1 becomes the page title; the rest renders as the body.
  const body = source.replace(/^#\s+.*\n/, '')

  return (
    <PageShell width="narrow">
      <PageHeader
        title={`${term} instructions`}
        lede={
          <>
            Read these before your first shift. Questions that are not answered here go to{' '}
            <a href={`mailto:${brand.email}`} className="text-accent underline underline-offset-4">
              {brand.email}
            </a>{brand.phone && (<>{' '}or{' '}
            <a href={telHref(brand.phone)} className="text-accent underline underline-offset-4">
              {brand.phone}
            </a></>)}
            .
          </>
        }
      />
      <Training text={brand.trainingText} url={brand.trainingUrl} />
      <Markdown source={body} />
    </PageShell>
  )
}
