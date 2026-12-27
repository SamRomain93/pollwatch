import { PageShell, PageHeader } from '@/components/ui'
import { getLimits } from '@/lib/admin/retention'
import { requireCapability } from '@/lib/auth/dal'
import { RetentionForms } from './forms'

export const metadata = { title:'Retention & deletion' }
export default async function RetentionPage() {
  const ctx = await requireCapability('setup.manage')
  const settings = await getLimits(ctx.user.userId)
  return <PageShell width="narrow">
    <PageHeader eyebrow="Owner tools" title="Retention & deletion"
      lede="Keep the records you need for an election and remove them when the retention period ends." />
    <RetentionForms settings={settings} />
  </PageShell>
}
