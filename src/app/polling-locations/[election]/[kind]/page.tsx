import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'

import { LocationList } from '@/components/location-list'
import { ElectionDayDeadlineNotice } from '@/components/signup-deadline'
import { Alert, PageHeader, PageShell } from '@/components/ui'
import type { LocationKind } from '@/lib/db/schema'
import { getElection } from '@/lib/queries/elections'
import { listLocations } from '@/lib/queries/locations'
import {
  EARLY_VOTING_CLOSED_NOTE,
  ELECTION_DAY_CLOSED_NOTE,
  earlyVotingSignupsClosed,
  electionDaySignupsClosed,
} from '@/lib/signups'
import { easternDateTimeToUtc, formatElectionDate } from '@/lib/time'

/** URL segment ↔ database enum. */
function toLocationKind(segment: string): LocationKind | null {
  if (segment === 'early-voting') return 'early_voting'
  if (segment === 'election-day') return 'election_day'
  return null
}

export async function generateMetadata(
  props: PageProps<'/polling-locations/[election]/[kind]'>,
): Promise<Metadata> {
  const { election, kind } = await props.params
  const found = await getElection(election)
  const label = kind === 'early-voting' ? 'Early Voting' : 'Election Day'
  return { title: found ? `${label} — ${found.name}` : label }
}

export default async function KindPage(props: PageProps<'/polling-locations/[election]/[kind]'>) {
  const { election: slug, kind: kindSegment } = await props.params
  const kind = toLocationKind(kindSegment)
  if (!kind) notFound()

  const election = await getElection(slug)
  if (!election) notFound()

  const locations = await listLocations(kind, election.id)
  if (locations.length === 0) notFound()

  const isEarly = kind === 'early_voting'
  const precinctCount = locations.reduce((n, l) => n + l.precincts.length, 0)
  const totalSeats = locations.reduce((n, l) => n + l.totalSlots, 0)
  const seats = `${totalSeats} total ${totalSeats === 1 ? 'seat' : 'seats'}`
  const kindClosed = isEarly
    ? earlyVotingSignupsClosed(election.earlyVotingStart, election.earlyVotingEnd)
    : electionDaySignupsClosed(election.electionDate)

  return (
    <PageShell>
      <nav aria-label="Breadcrumb" className="mb-6 text-sm">
        <Link href={`/polling-locations/${election.slug}`} className="inline-flex min-h-11 items-center text-muted hover:text-foreground">
          <span aria-hidden>←</span> {election.name}
        </Link>
      </nav>

      <PageHeader
        eyebrow={`${election.name} · ${isEarly ? 'Early voting' : 'Election Day'}`}
        title={isEarly ? 'Early voting locations' : 'Election Day locations'}
        lede={
          isEarly && election.earlyVotingStart && election.earlyVotingEnd ? (
            <>
              {formatElectionDate(easternDateTimeToUtc(election.earlyVotingStart, '09:00'))} through{' '}
              {formatElectionDate(easternDateTimeToUtc(election.earlyVotingEnd, '09:00'))} at{' '}
              {locations.length} {locations.length === 1 ? 'site' : 'sites'}. {seats}. Check each site for dates and times.
            </>
          ) : (
            <>
              {formatElectionDate(easternDateTimeToUtc(election.electionDate, '07:00'))}.{' '}
              {locations.length} polling {locations.length === 1 ? 'location' : 'locations'}.
              {precinctCount > 0 && ` ${precinctCount} ${precinctCount === 1 ? 'precinct' : 'precincts'}.`}{' '}
              {seats}. Check each site for shift times.
            </>
          )
        }
      />

      {kindClosed ? (
        <div className="mb-8">
          <Alert tone="warning">
            <p className="text-base font-semibold">
              {isEarly ? EARLY_VOTING_CLOSED_NOTE : ELECTION_DAY_CLOSED_NOTE}
            </p>
          </Alert>
        </div>
      ) : (
        !isEarly &&
        election.shiftSignupsOpen && (
          <div className="mb-8">
            <ElectionDayDeadlineNotice electionDate={election.electionDate} />
          </div>
        )
      )}

      <LocationList
        locations={locations}
        basePath={`/polling-locations/${election.slug}/${kindSegment}`}
        searchable={locations.length > 20}
        signupsClosed={kindClosed || !election.shiftSignupsOpen}
      />
    </PageShell>
  )
}
