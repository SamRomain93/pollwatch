import type { Metadata } from 'next'
import Link from 'next/link'
import { PageHeader, PageShell } from '@/components/ui'
import { getPolicy } from '@/lib/policy'

export const metadata: Metadata = { title: 'Terms' }
export const dynamic = 'force-dynamic'

export default async function TermsPage() {
  const stored = await getPolicy()
  const policy = stored?.reviewed ? stored : null
  return (
    <PageShell width="narrow">
      <PageHeader title="Terms" eyebrow={policy?.jurisdiction || undefined} />
      <div className="space-y-5 break-words text-base leading-relaxed">
        <p className="whitespace-pre-wrap">{policy?.terms || 'The organizers have not published terms. Submit no registration or designation information until intake is open.'}</p>
        {policy?.contactEmail && <p>Questions: <a className="text-accent underline" href={`mailto:${policy.contactEmail}`}>{policy.contactEmail}</a>.</p>}
        <p><Link href="/privacy" className="text-accent underline">Privacy notice</Link> · <Link href="/" className="text-accent underline">Home</Link></p>
      </div>
    </PageShell>
  )
}
