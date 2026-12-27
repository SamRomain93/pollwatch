import type { Metadata } from 'next'
import Link from 'next/link'
import { redirect } from 'next/navigation'

import { Alert, Card, CoverageBadge, PageHeader, PageShell } from '@/components/ui'
import { getSessionUser } from '@/lib/auth/session'
import { listElections } from '@/lib/queries/elections'
import { easternDateTimeToUtc, formatElectionDate } from '@/lib/time'

export const metadata: Metadata = { title: 'Polling Locations' }

export default async function PollingLocationsPage(props: PageProps<'/polling-locations'>) {
  const [user, params, elections] = await Promise.all([
    getSessionUser(),
    props.searchParams,
    listElections(),
  ])

  // Only elections still taking sign-ups belong here. A closed election's
  // voting dates still appear on the home page, where they serve voters rather
  // than volunteers.
  const open = elections.filter((e) => e.shiftSignupsOpen)
  if (open.length === 1) redirect(`/polling-locations/${open[0].slug}`)

  return (
    <PageShell>
      <PageHeader
        eyebrow={user ? 'Step 3 of 3' : undefined}
        title="Polling locations"
        lede="Choose an election, then pick a location and the hours you can cover."
      />

      {params.welcome === '1' && (
        <div className="mb-8">
          <Alert tone="success" title="Your account is ready">
            You are signed in. Pick an election below and claim as many shifts as you like.
          </Alert>
        </div>
      )}

      {!user && (
        <div className="mb-8">
          <Alert tone="info">
            You can browse without signing in.{' '}
            <Link href="/register" className="font-medium text-accent underline underline-offset-4">
              Register
            </Link>{' '}
            or{' '}
            <Link href="/sign-in" className="font-medium text-accent underline underline-offset-4">
              sign in
            </Link>{' '}
            to claim a shift.
          </Alert>
        </div>
      )}

      {open.length === 0 ? (
        <Alert tone="info" title="No upcoming elections">
          There is nothing to sign up for yet. Check back, or email us.
        </Alert>
      ) : (
        <div className="grid gap-5 sm:grid-cols-2">
          {open.map((election) => {
            const open = election.totalSlots - election.filledSlots
            return (
              <Link key={election.id} href={`/polling-locations/${election.slug}`} className="group block">
                <Card className="h-full transition-colors group-hover:border-accent">
                  <div className="flex items-start justify-between gap-4">
                    <p className="text-xs font-medium uppercase tracking-widest text-subtle">
                      {election.kind}
                    </p>
                    <CoverageBadge filled={election.filledSlots} total={election.totalSlots} />
                  </div>
                  <h2 className="mt-3 text-2xl font-semibold tracking-tight group-hover:text-accent">
                    {election.name}
                  </h2>
                  <p className="mt-2 font-medium">
                    {formatElectionDate(easternDateTimeToUtc(election.electionDate, '07:00'))}
                  </p>
                  {election.hasEarlyVoting && (
                    <p className="mt-1 text-sm text-muted">
                      Early voting{' '}
                      {formatElectionDate(easternDateTimeToUtc(election.earlyVotingStart!, '09:00'))
                        .replace(/, \d{4}$/, '')}{' '}
                      –{' '}
                      {formatElectionDate(easternDateTimeToUtc(election.earlyVotingEnd!, '09:00'))
                        .replace(/^\w+, /, '')}
                    </p>
                  )}
                  <p className="mt-4 text-sm text-muted tabular-nums">
                    {open > 0 ? `${open} of ${election.totalSlots} slots still open` : 'Fully covered'}
                  </p>
                  <p className="mt-6 text-sm font-medium text-accent">
                    View locations <span aria-hidden>→</span>
                  </p>
                </Card>
              </Link>
            )
          })}
        </div>
      )}
    </PageShell>
  )
}
