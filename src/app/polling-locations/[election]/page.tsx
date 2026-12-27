import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'

import { DesignationNotice } from '@/components/designation-notice'
import { ElectionDayDeadlineNotice } from '@/components/signup-deadline'
import { Alert, ButtonLink, Card, CoverageBadge, PageHeader, PageShell } from '@/components/ui'
import { SHIFT_SLOTS } from '@/lib/config'
import { getElection } from '@/lib/queries/elections'
import { listLocations } from '@/lib/queries/locations'
import {
  EARLY_VOTING_CLOSED_NOTE,
  ELECTION_DAY_CLOSED_NOTE,
  earlyVotingSignupsClosed,
  electionDaySignupsClosed,
} from '@/lib/signups'
import { easternDateTimeToUtc, formatElectionDate } from '@/lib/time'

export async function generateMetadata(
  props: PageProps<'/polling-locations/[election]'>,
): Promise<Metadata> {
  const { election } = await props.params
  const found = await getElection(election)
  return { title: found?.name ?? 'Election' }
}

export default async function ElectionPage(props: PageProps<'/polling-locations/[election]'>) {
  const { election: slug } = await props.params
  const election = await getElection(slug)
  if (!election) notFound()

  const [early, day] = await Promise.all([
    listLocations('early_voting', election.id),
    listLocations('election_day', election.id),
  ])

  const total = (list: typeof early) => ({
    locations: list.length,
    slots: list.reduce((n, l) => n + l.totalSlots, 0),
    filled: list.reduce((n, l) => n + l.filledSlots, 0),
  })

  const groups = [
    {
      kind: 'early-voting' as const,
      eyebrow: 'Early voting',
      when:
        election.earlyVotingStart && election.earlyVotingEnd
          ? `${formatElectionDate(easternDateTimeToUtc(election.earlyVotingStart, '09:00'))} – ${formatElectionDate(easternDateTimeToUtc(election.earlyVotingEnd, '09:00'))}`
          : null,
      shifts: election.earlyVotingShifts,
      ...total(early),
    },
    {
      kind: 'election-day' as const,
      eyebrow: 'Election Day',
      when: formatElectionDate(easternDateTimeToUtc(election.electionDate, '07:00')),
      shifts: election.electionDayShifts,
      ...total(day),
    },
  ].filter((g) => g.locations > 0)

  return (
    <PageShell>
      <nav aria-label="Breadcrumb" className="mb-6 text-sm">
        <Link href="/polling-locations" className="inline-flex min-h-11 items-center text-muted hover:text-foreground">
          <span aria-hidden>←</span> All elections
        </Link>
      </nav>

      <PageHeader
        eyebrow={election.kind}
        title={election.name}
        lede="Choose early voting or Election Day, then pick a location and the hours you can cover."
      />

      {election.shiftSignupsOpen && !electionDaySignupsClosed(election.electionDate) && (
        <div className="mb-8">
          <ElectionDayDeadlineNotice electionDate={election.electionDate} />
        </div>
      )}

      {election.shiftSignupsOpen ? (
        <div className="mb-8">
          <DesignationNotice election={election} />
        </div>
      ) : (
        <div className="mb-8">
          <Alert tone="warning" title="Poll watcher sign-ups are closed for this election">
            <p>
              {election.signupsClosedNote ??
                'This election is not accepting new volunteers.'}
            </p>
            <p className="mt-3">
              <Link
                href="/polling-locations"
                className="font-medium underline underline-offset-4"
              >
                View all elections
              </Link>
            </p>
          </Alert>
        </div>
      )}

      <div className="grid gap-5 sm:grid-cols-2">
        {election.shiftSignupsOpen &&
          groups.map((group) => {
            const closed =
              group.kind === 'early-voting'
                ? earlyVotingSignupsClosed(election.earlyVotingStart, election.earlyVotingEnd)
                : electionDaySignupsClosed(election.electionDate)

            if (closed) {
              return (
                <Card key={group.kind} className="h-full">
                  <p className="text-xs font-medium uppercase tracking-widest text-subtle">
                    {group.eyebrow}
                  </p>
                  <p className="mt-3 text-lg font-semibold tracking-tight">
                    {group.kind === 'early-voting' ? EARLY_VOTING_CLOSED_NOTE : ELECTION_DAY_CLOSED_NOTE}
                  </p>
                  <div className="mt-5">
                    <ButtonLink
                      href={`/polling-locations/${election.slug}/${group.kind}`}
                      variant="secondary"
                      className="w-full sm:w-auto"
                    >
                      View existing shifts
                    </ButtonLink>
                  </div>
                </Card>
              )
            }

            return (
          <Link
            key={group.kind}
            href={`/polling-locations/${election.slug}/${group.kind}`}
            className="group block"
          >
            <Card className="h-full transition-colors group-hover:border-accent">
              <div className="flex items-start justify-between gap-4">
                <p className="text-xs font-medium uppercase tracking-widest text-subtle">
                  {group.eyebrow}
                </p>
                <CoverageBadge filled={group.filled} total={group.slots} />
              </div>
              <h2 className="mt-3 text-2xl font-semibold tracking-tight group-hover:text-accent">
                {group.locations} {group.locations === 1 ? 'location' : 'locations'}
              </h2>
              {group.when && <p className="mt-2 font-medium">{group.when}</p>}
              <p className="mt-1 text-sm text-muted">
                {group.shifts.length} {group.shifts.length === 1 ? 'shift' : 'shifts'} a day ·{' '}
                {SHIFT_SLOTS.length} per shift
              </p>
              <p className="mt-6 text-sm font-medium text-accent">
                View locations <span aria-hidden>→</span>
              </p>
            </Card>
          </Link>
            )
          })}
      </div>
    </PageShell>
  )
}
