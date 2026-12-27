import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { DesignationNotice } from '@/components/designation-notice'
import { ElectionDayDeadlineNotice } from '@/components/signup-deadline'
import { PageHeader, PageShell } from '@/components/ui'
import { InterestSurface } from '@/app/interest/interest-surface'
import { getSessionUser } from '@/lib/auth/session'
import { getBrand } from '@/lib/brand'
import { DEFAULT_BRAND } from '@/lib/brand/profile'
import { getPolicy } from '@/lib/policy'
import { intakeFormConfig, permitsCollection } from '@/lib/policy/model'
import { nextElection } from '@/lib/queries/elections'
import { electionDaySignupsClosed } from '@/lib/signups'
import { attachVolunteerProfile, register } from './actions'
import { RegisterForm } from './register-form'

export const metadata: Metadata = { title: 'Register' }

export default async function RegisterPage() {
  const user = await getSessionUser()
  if (user?.volunteerId) redirect('/my-shifts')
  const [policy, currentBrand] = await Promise.all([getPolicy(), getBrand()])
  const brand = currentBrand ?? DEFAULT_BRAND
  if (!policy || !permitsCollection(policy)) return <InterestSurface policy={policy} brand={brand} />
  const election = await nextElection()
  if (!election) return <InterestSurface policy={policy} brand={brand} />
  const detailsTitle = `Add your ${brand.term} details`
  if (user && !user.email) return (
    <PageShell width="narrow"><PageHeader title={detailsTitle} lede="Ask your organizer to set an email address on your account before you register." /></PageShell>
  )

  return (
    <PageShell width="narrow">
      <PageHeader eyebrow={election.name} title={user ? detailsTitle : `Register as ${/^[aeiou]/i.test(brand.term) ? 'an' : 'a'} ${brand.term}`}
        lede={user ? `Add your ${brand.term} profile to your existing account.` : 'After you submit, check your email for a confirmation link. Registration is not a shift assignment or official designation.'} />
      <div className="mb-6 space-y-3">
        {!electionDaySignupsClosed(election.electionDate) && <ElectionDayDeadlineNotice electionDate={election.electionDate} />}
        <DesignationNotice election={election} />
      </div>
      <RegisterForm key={policy.revision} action={user ? attachVolunteerProfile : register} config={intakeFormConfig(policy)} electionId={election.id} term={brand.term} defaultEmail={user?.email ?? undefined} />
    </PageShell>
  )
}
