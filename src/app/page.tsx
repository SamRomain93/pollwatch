import Link from 'next/link'
import { redirect } from 'next/navigation'

import { ElectionDayDeadlineNotice } from '@/components/signup-deadline'
import { ButtonLink, Card, PageShell } from '@/components/ui'
import { getSessionUser } from '@/lib/auth/session'
import { getBrand } from '@/lib/brand'
import { CONTENT_DEFAULTS } from '@/lib/content-defaults'
import { getContentMap } from '@/lib/content'
import { getInstallationState } from '@/lib/installation/runtime'
import { getPolicy } from '@/lib/policy'
import { permitsCollection, permitsMinimalInterest } from '@/lib/policy/model'
import { listElections, type ElectionSummary } from '@/lib/queries/elections'
import { listLocations } from '@/lib/queries/locations'
import { earlyVotingSignupsClosed, electionDaySignupsClosed } from '@/lib/signups'
import { telHref } from '@/lib/tel'
import { easternDateKey } from '@/lib/time'

export const dynamic = 'force-dynamic'

const dateLabel = new Intl.DateTimeFormat('en-US', { dateStyle: 'full', timeZone: 'UTC' })

export default async function HomePage() {
  if (await getInstallationState() !== 'installed') redirect('/install')

  const [user, elections, content, brand, policy] = await Promise.all([
    getSessionUser(), listElections(), getContentMap(), getBrand(), getPolicy(),
  ])
  const now = new Date()
  const today = easternDateKey(now)
  // Seeded sites and day counts reflect the actual schedule, not its original template.
  const detail = await Promise.all(elections.map(async (election) => {
    const [early, day] = election.shiftSignupsOpen
      ? await Promise.all([listLocations('early_voting', election.id), listLocations('election_day', election.id)])
      : [[], []]
    const earlyOpen = early.length > 0 && Boolean(election.earlyVotingEnd && election.earlyVotingEnd >= today) &&
      !earlyVotingSignupsClosed(election.earlyVotingStart, election.earlyVotingEnd, now)
    const dayOpen = day.length > 0 && election.electionDate >= today && !electionDaySignupsClosed(election.electionDate, now)
    return { election, early, day, earlyOpen, dayOpen }
  }))
  const ordered = [...detail].sort((a, b) => Number(b.election.shiftSignupsOpen) - Number(a.election.shiftSignupsOpen))
  const hasOpenShifts = ordered.some(({ earlyOpen, dayOpen }) => earlyOpen || dayOpen)
  const registrationOpen = hasOpenShifts && permitsCollection(policy)
  const mayRegister = registrationOpen && (!user || Boolean(user.email)) && !user?.volunteerId
  const mayChoose = hasOpenShifts && Boolean(user?.volunteerId)
  const mayJoinInterest = !registrationOpen && !mayChoose && permitsMinimalInterest(policy)
  const titleTerm = brand.term.charAt(0).toUpperCase() + brand.term.slice(1)
  const copy = (text: string) => text.replace(/\{(term|Term)\}/g, (_match, token) => token === 'term' ? brand.term : titleTerm)
  const wording = (key: 'home.h1' | 'home.lede' | 'home.slotsNote') => content[key] ?? CONTENT_DEFAULTS[key]

  return (
    <PageShell>
      <section className="border-b border-line pb-10">
        <p className="break-words text-sm font-medium uppercase tracking-wider text-subtle">{brand.name}</p>
        <h1 className="mt-3 max-w-3xl break-words text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">
          {mayRegister || mayChoose ? copy(wording('home.h1')) : `Future ${brand.term} opportunities`}
        </h1>
        <p className="mt-5 max-w-2xl text-lg leading-relaxed text-muted">
          {mayRegister || mayChoose ? copy(wording('home.lede')) : mayJoinInterest
            ? `Join our interest list to hear about future ${brand.term} opportunities. This is not registration or an assignment; no dates or shifts are promised.`
            : `New ${brand.term} registration is not available right now. Existing volunteers can sign in to view their shifts.`}
        </p>
        {ordered.filter(({ dayOpen }) => dayOpen).map(({ election }) => (
          <ElectionDayDeadlineNotice key={election.id} electionDate={election.electionDate} now={now} />
        ))}
        <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
          {mayChoose && <ButtonLink href="/polling-locations" className="w-full sm:w-auto">Choose your {brand.term} shift</ButtonLink>}
          {mayRegister && <ButtonLink href="/register" className="w-full sm:w-auto">{user ? `Add your ${brand.term} details` : `Start ${brand.term} registration`}</ButtonLink>}
          {mayJoinInterest && <ButtonLink href="/interest" className="w-full sm:w-auto">Join the next-cycle interest list</ButtonLink>}
          {user ? (
            <ButtonLink href="/my-shifts" variant="secondary" className="w-full sm:w-auto">My shifts</ButtonLink>
          ) : (
            <ButtonLink href="/sign-in" variant="secondary" className="w-full sm:w-auto">Already registered? Sign in</ButtonLink>
          )}
        </div>
      </section>

      {ordered.map(({ election, early, day, earlyOpen, dayOpen }) => (
        <section key={election.id} className="border-b border-line py-8 last:border-b-0">
          <h2 className="mb-4 break-words text-xl font-semibold tracking-tight">{election.name}</h2>
          {!election.shiftSignupsOpen ? (
            <p className="rounded-lg border border-line bg-surface-muted px-4 py-3 leading-relaxed text-muted">
              {election.signupsClosedNote ?? `${titleTerm} sign-ups are closed for this election.`}
            </p>
          ) : (
            <>
              <p className="text-base text-muted">
                {election.shiftDays.toLocaleString()} scheduled {election.shiftDays === 1 ? 'day' : 'days'}.{' '}
                {copy(fillSlotCounts(wording('home.slotsNote'), election))}
              </p>
              {(earlyOpen || dayOpen) && <p className="mt-2 text-muted">Shift times vary by location and date. Check the schedule for the site you plan to cover.</p>}
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                {early.length > 0 && (
                  <Card>
                    <h3 className="text-lg font-semibold">Early voting</h3>
                    <p className="mt-2 text-muted">{early.length.toLocaleString()} {early.length === 1 ? 'site' : 'sites'}</p>
                    {earlyOpen ? (
                      <ButtonLink href={`/polling-locations/${election.slug}/early-voting`} variant="secondary" className="mt-4 w-full sm:w-auto">
                        View early voting locations
                      </ButtonLink>
                    ) : <p className="mt-2 text-muted">Early voting {brand.term} sign-ups are closed.</p>}
                  </Card>
                )}
                {day.length > 0 && (
                  <Card>
                    <h3 className="text-lg font-semibold">Election Day</h3>
                    {dayOpen && (
                      <time className="mt-2 block text-muted" dateTime={election.electionDate}>
                        {dateLabel.format(new Date(`${election.electionDate}T00:00:00Z`))}
                      </time>
                    )}
                    <p className="mt-2 text-muted">{day.length.toLocaleString()} {day.length === 1 ? 'polling location' : 'polling locations'}</p>
                    {dayOpen ? (
                      <ButtonLink href={`/polling-locations/${election.slug}/election-day`} variant="secondary" className="mt-4 w-full sm:w-auto">
                        View Election Day locations
                      </ButtonLink>
                    ) : <p className="mt-2 text-muted">Election Day {brand.term} sign-ups are closed.</p>}
                  </Card>
                )}
              </div>
            </>
          )}
        </section>
      ))}

      <section className="pt-8">
        <p className="break-words text-base text-muted">
          Questions? Read the{' '}
          <Link href="/instructions" className="text-accent underline underline-offset-4">{brand.term} instructions</Link>{' '}
          or email{' '}
          <a href={`mailto:${brand.email}`} className="text-accent underline underline-offset-4">{brand.email}</a>{brand.phone && (<>{' '}or call{' '}
          <a href={telHref(brand.phone)} className="text-accent underline underline-offset-4">{brand.phone}</a></>)}.
        </p>
      </section>
    </PageShell>
  )
}

function fillSlotCounts(template: string, election: ElectionSummary): string {
  return template
    .replaceAll('{shifts}', election.primarySlots.toLocaleString())
    .replaceAll('{backups}', election.backupSlots.toLocaleString())
    .replaceAll('{total}', election.totalSlots.toLocaleString())
}
