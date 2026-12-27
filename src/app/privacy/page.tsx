import type { Metadata } from 'next'
import Link from 'next/link'
import { PageHeader, PageShell } from '@/components/ui'
import { getPolicy } from '@/lib/policy'

export const metadata: Metadata = { title: 'Privacy notice' }
export const dynamic = 'force-dynamic'

export default async function PrivacyPage() {
  const stored = await getPolicy()
  const policy = stored?.reviewed ? stored : null
  return (
    <PageShell width="narrow">
      <PageHeader title="Privacy notice" eyebrow={policy?.jurisdiction || undefined} />
      <div className="space-y-5 break-words text-base leading-relaxed">
        <p className="whitespace-pre-wrap">{policy?.privacyNotice || 'The organizers have not published a privacy notice. Intake stays closed until the required notices and settings are in place.'}</p>
        {policy?.contactEmail && <p>Privacy questions or requests: <a className="text-accent underline" href={`mailto:${policy.contactEmail}`}>{policy.contactEmail}</a>.</p>}
        <p><Link href="/terms" className="text-accent underline">Terms</Link> · <Link href="/" className="text-accent underline">Home</Link></p>
      </div>
    </PageShell>
  )
}
