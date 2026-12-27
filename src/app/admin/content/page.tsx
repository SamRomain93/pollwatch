import type { Metadata } from 'next'

import { PageHeader, PageShell } from '@/components/ui'
import { requireCapability } from '@/lib/auth/dal'
import { CONTENT_HELP, CONTENT_KEYS, CONTENT_LABEL, getContentMap, listOverriddenKeys } from '@/lib/content'

import { ContentEditor } from './content-editor'

export const metadata: Metadata = { title: 'Site wording' }

export default async function AdminContentPage() {
  // Owner-only, like election setup. requireCapability redirects rather
  // than renders, and updateContent re-checks the same capability server-side.
  await requireCapability('content.edit')

  const [values, overridden] = await Promise.all([getContentMap(), listOverriddenKeys()])

  return (
    <PageShell>
      <PageHeader
        title="Site wording"
        lede="The words on the public pages. Dates, addresses and shift times are not here — those are operational data, and changing them by hand would put the site out of step with the schedule."
      />

      <div className="space-y-6">
        {CONTENT_KEYS.map((key) => (
          <ContentEditor
            key={key}
            contentKey={key}
            label={CONTENT_LABEL[key]}
            help={CONTENT_HELP[key]}
            value={values[key]}
            edited={overridden.has(key)}
            multiline={key === 'instructions.body'}
          />
        ))}
      </div>
    </PageShell>
  )
}
