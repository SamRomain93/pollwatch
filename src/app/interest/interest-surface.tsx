import Link from 'next/link'
import { PageHeader, PageShell } from '@/components/ui'
import { DEFAULT_BRAND, type PublicBrand } from '@/lib/brand/profile'
import { interestNotice } from '@/lib/interest'
import { INTEREST_CLOSED, permitsMinimalInterest, type Policy } from '@/lib/policy/model'
import { InterestForm } from './interest-form'

export function InterestSurface({ policy, brand = DEFAULT_BRAND }: { policy: Policy | null; brand?: PublicBrand }) {
  const notice = policy && permitsMinimalInterest(policy) ? interestNotice(policy.revision, brand) : null
  return (
    <PageShell width="narrow">
      <PageHeader eyebrow={brand.name} title={`Next-cycle ${brand.term} interest list`} lede={notice ? 'Leave your name and email so organizers can contact you about future opportunities. No dates, locations or shifts are being offered here.' : INTEREST_CLOSED} />
      {policy && notice && <>
        <p className="mb-6 text-base leading-relaxed text-muted">This is an expression of interest only — not registration, training, credentials, official designation or a shift assignment. Any future requirements and availability will be explained separately.</p>
        <InterestForm key={notice.revision} revision={notice.revision} contactEmail={policy.contactEmail} consentText={notice.text} />
      </>}
      <p className="mt-8 text-base text-muted">Already registered? Your existing account and records are unchanged. <Link className="font-medium text-accent underline" href="/sign-in">Sign in</Link>.</p>
      <p className="mt-3 text-sm text-muted"><Link href="/privacy" className="underline">Privacy notice</Link> · <Link href="/terms" className="underline">Terms</Link></p>
    </PageShell>
  )
}
