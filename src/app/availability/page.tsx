import type { Metadata } from 'next'
import { DesignationNotice } from '@/components/designation-notice'
import { ElectionDayDeadlineNotice } from '@/components/signup-deadline'
import { Alert, ButtonLink, Card, PageHeader, PageShell } from '@/components/ui'
import { requireUser } from '@/lib/auth/dal'
import { getBrand } from '@/lib/brand'
import { HistoryView } from '@/lib/crew/history-view'
import { invitationReceipt } from '@/lib/crew/invite-permission'
import { crewHistory, ownAvailability, PAGE_SIZE } from '@/lib/crew/store'
import { INITIAL_CYCLE, registrationComplete } from '@/lib/crew/workflow'
import { getPolicy } from '@/lib/policy'
import { COLLECTION_CLOSED, intakeFormConfig, permitsCollection } from '@/lib/policy/model'
import { nextElection } from '@/lib/queries/elections'
import { ELECTION_TZ, formatElectionDate } from '@/lib/time'
import { RegisterForm } from '@/app/register/register-form'
import { completeRegistration } from './actions'
import { AvailabilityForm, InvitePreference } from './forms'

export const metadata: Metadata = { title: 'My availability' }
export const dynamic = 'force-dynamic'

export default async function AvailabilityPage({ searchParams }: PageProps<'/availability'>) {
  const user = await requireUser('/availability')
  if (user.role !== 'volunteer') return <PageShell width="narrow">
    <PageHeader title="My availability" />
    <Alert>Sign in with an active volunteer account to use My availability.</Alert>
  </PageShell>
  if (!user.volunteerId) return <PageShell width="narrow">
    <PageHeader title="My availability" />
    <Alert>You need a volunteer profile before you can share your availability.</Alert>
    <ButtonLink href="/register" className="mt-4">Add volunteer details</ButtonLink>
  </PageShell>
  const { history: offset } = await searchParams
  const page = typeof offset === 'string' && /^\d{1,5}$/.test(offset) ? Math.max(1, Number(offset)) : 1
  const [{ person, cycles, today }, history, policy, brand] = await Promise.all([
    ownAvailability(user.volunteerId), crewHistory(user.volunteerId, page), getPolicy(), getBrand(),
  ])
  if (!person) return <PageShell width="narrow"><Alert tone="warning">Your volunteer profile is not available.</Alert></PageShell>
  const needsRegistration = !registrationComplete(person)
  const writes = permitsCollection(policy)
  const election = needsRegistration && writes && person.emailConfirmedAt ? await nextElection() : null
  const receipt = invitationReceipt(person)
  const enabled = Boolean(receipt.inviteOptIn && receipt.consentAt && receipt.consentText?.trim())
  return <PageShell width="narrow">
    <PageHeader title="My availability" lede={`Share times you can serve in ${ELECTION_TZ}, the organizer’s local time zone. Sharing availability does not book a shift.`}
      actions={<ButtonLink variant="secondary" href="/my-shifts">My shifts</ButtonLink>} />
    <div className="space-y-6">
      {!writes && <Alert tone="warning">Collection is closed. You can still view your records and turn off email invitations for a verified address.</Alert>}
      {needsRegistration && <section><Card className="space-y-4">
        <h2 className="text-xl font-semibold">Complete volunteer registration</h2>
        <p>Activating your account confirms the email address on file, but does not register or qualify you to serve. The address verified at activation is retained.</p>
        {!person.emailConfirmedAt ? <Alert tone="warning">Verify your email before completing registration.</Alert>
          : policy && election ? <>
            <ElectionDayDeadlineNotice electionDate={election.electionDate} />
            <DesignationNotice election={election} />
            <RegisterForm key={policy.revision} action={completeRegistration} config={intakeFormConfig(policy)}
              electionId={election.id} term={brand.term} defaultEmail={person.email} />
          </> : <Alert tone="warning">{COLLECTION_CLOSED}</Alert>}
      </Card></section>}
      <section><Card className="space-y-4">
        <h2 className="text-xl font-semibold">Email invitations</h2>
        <p>This is separate from registration, the interest list, and text message consent.</p>
        {person.emailSuppressedAt && <Alert tone="warning">The email address on file is marked undeliverable. Contact the organizer to resolve that before expecting invitations.</Alert>}
        {(writes || enabled) && person.emailConfirmedAt ? <InvitePreference enabled={enabled} /> : <p>{enabled ? 'Invitation emails are enabled.' : 'Invitation emails are not enabled.'} Contact the organizer to request removal.</p>}
      </Card></section>
      <section className="space-y-4" aria-label="Availability by election">
        <h2 className="text-xl font-semibold">Availability by election</h2>
        {!cycles.length && <p className="text-muted">No elections are currently available.</p>}
        {cycles.map(election => {
          const cycle = election.cycle ?? INITIAL_CYCLE
          const windows = election.cycle?.availability ?? []
          const editable = writes && election.isActive && election.date >= today
          return <Card className="space-y-3" key={election.id}>
            <h3 className="font-semibold">{election.name} · {election.date}</h3>
            <p>Training: {cycle.trainedAt ? formatElectionDate(cycle.trainedAt) : 'not recorded'} · Approval: {cycle.approval} · Credentials: {cycle.credential}</p>
            {editable ? <>
              <p className="text-muted">Pick Election Day ({election.date}){election.earlyVotingStart && election.earlyVotingEnd && ` or an early voting date (${election.earlyVotingStart} through ${election.earlyVotingEnd})`}.</p>
              <AvailabilityForm electionId={election.id} today={today} lastDate={election.date} saved={windows.filter(w => w.date >= today)} />
            </> : <p className="text-muted">{windows.length ? windows.map(w => `${w.date} ${w.start}–${w.end}`).join('; ') : 'No saved availability.'}</p>}
          </Card>
        })}
      </section>
      <section id="history"><Card className="space-y-4">
        <h2 className="text-xl font-semibold">My attendance history</h2>
        <HistoryView history={history} />
        <nav aria-label="My attendance history pages" className="flex flex-wrap gap-2">
          {page > 1 && <ButtonLink variant="secondary" href={`/availability?history=${page - 1}#history`}>Previous</ButtonLink>}
          {page * PAGE_SIZE < Math.max(history.total, history.releaseTotal) && <ButtonLink variant="secondary" href={`/availability?history=${page + 1}#history`}>Next</ButtonLink>}
        </nav>
      </Card></section>
    </div>
  </PageShell>
}
