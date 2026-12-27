import type { Metadata } from 'next'
import { redirect } from 'next/navigation'

import { PageHeader, PageShell } from '@/components/ui'
import type { ActionResult } from '@/lib/admin/action'
import { requireCapability } from '@/lib/auth/dal'
import { getBrandEditor } from '@/lib/brand'

import { BrandEditor } from './brand-editor'
import { updateBrand } from './mutation'

export const metadata: Metadata = { title: 'Branding' }

export default async function BrandPage() {
  const access = await requireCapability('content.edit')
  if (access.role !== 'owner') redirect('/admin')
  const { values, assets } = await getBrandEditor()

  async function save(_previous: ActionResult | null, form: FormData): Promise<ActionResult> {
    'use server'
    // updateBrand resolves a fresh admin context, not the page's access value.
    return updateBrand(form)
  }

  return (
    <PageShell width="narrow">
      <PageHeader
        title="Branding"
        lede="Set the identity volunteers see on the site and in email. Leave text fields blank to use the installation defaults."
      />
      <BrandEditor action={save} values={values} assets={assets} />
    </PageShell>
  )
}
