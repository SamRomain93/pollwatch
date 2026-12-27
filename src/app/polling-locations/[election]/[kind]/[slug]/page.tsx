import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'

import { ShiftBoard } from '@/components/shift-board'
import { ElectionDayDeadlineNotice } from '@/components/signup-deadline'
import { Alert, ButtonLink, Card, PageHeader, PageShell } from '@/components/ui'
import { getAdminContext } from '@/lib/auth/dal'
import { getSessionUser } from '@/lib/auth/session'
import { locationInScope } from '@/lib/queries/scope'
import type { LocationKind } from '@/lib/db/schema'
import { getElection } from '@/lib/queries/elections'
import { db } from '@/lib/db'
import { volunteerCycles, volunteers } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { getLocation, getShiftsForLocation, locationHasShifts } from '@/lib/queries/locations'
import { eligibleForPlacement } from '@/lib/shifts/eligibility'
import { placementCycle } from '@/lib/shifts/eligibility-query'
import { bookingRevision } from '@/lib/shifts/revision'
import {
  EARLY_VOTING_CLOSED_NOTE,
  ELECTION_DAY_CLOSED_NOTE,
  ELECTION_DAY_EXISTING_HINT,
  ELECTION_DAY_REOPENED_NOTE,
  earlyVotingSignupsClosed,
  electionDaySignupsClosed,
} from '@/lib/signups'

function toLocationKind(segment: string): LocationKind | null {
  if (segment === 'early-voting') return 'early_voting'
  if (segment === 'election-day') return 'election_day'
  return null
}

export async function generateMetadata(
  props: PageProps<'/polling-locations/[election]/[kind]/[slug]'>,
): Promise<Metadata> {
  const { kind, slug } = await props.params
  const locationKind = toLocationKind(kind)
  const location = locationKind ? await getLocation(locationKind, slug) : null
  return { title: location?.name ?? 'Location' }
}

export default async function LocationPage(
  props: PageProps<'/polling-locations/[election]/[kind]/[slug]'>,
) {
  const { election: electionSlug, kind: kindSegment, slug } = await props.params
  const kind = toLocationKind(kindSegment)
  if (!kind) notFound()

  const [election, location, user] = await Promise.all([
    getElection(electionSlug),
    getLocation(kind, slug),
    getSessionUser(),
  ])
  if (!election || !location) notFound()

  // Show roster names only within the authenticated administrator’s scope.
  const admin = await getAdminContext(user)
  const canManage = admin
    ? admin.can('shifts.manage') && (await locationInScope(admin.scope, location.id))
    : false

  const shifts = await getShiftsForLocation(
    location.id,
    election.id,
    user?.volunteerId ?? null,
    canManage,
  )

  // An empty board is two different things. A location that was never part of
  // this election is a bad URL; one whose shifts have all started is a page
  // somebody bookmarked yesterday, and should say so rather than 404.
  if (shifts.length === 0) {
    if (!(await locationHasShifts(location.id, election.id))) notFound()
  }

  // Respect the optional earlier-registration exception.
  const profile = user?.volunteerId
    ? await db
        .select({ createdAt: volunteers.createdAt, confirmedEligibility: volunteers.confirmedEligibility,
          approval: volunteerCycles.approval, credential: volunteerCycles.credential })
        .from(volunteers)
        .leftJoin(volunteerCycles, placementCycle(election.id))
        .where(eq(volunteers.id, user.volunteerId))
        .limit(1)
        .then((rows) => rows[0] ?? null)
    : null
  const signupBlock = !user?.volunteerId ? undefined : !profile?.confirmedEligibility ? 'registration'
    : eligibleForPlacement(profile.confirmedEligibility, profile) ? undefined : 'cycle'
  const closedForEveryoneNew = kind === 'election_day' && electionDaySignupsClosed(election.electionDate)
  const kindClosed =
    kind === 'early_voting'
      ? earlyVotingSignupsClosed(election.earlyVotingStart, election.earlyVotingEnd)
      : electionDaySignupsClosed(election.electionDate, new Date(), profile?.createdAt)
  const reopenedForViewer = closedForEveryoneNew && !kindClosed
  const signupsClosed = !election.isActive || !election.shiftSignupsOpen || kindClosed

  const totalSlots = shifts.reduce((n, s) => n + s.slots.reduce((sum, role) => sum + role.capacity, 0), 0)
  const filledSlots = shifts.reduce((n, s) => n + s.slots.reduce((sum, role) => sum + role.filled, 0), 0)
  const basePath = `/polling-locations/${election.slug}/${kindSegment}`
  const mapQuery = encodeURIComponent(
    `${location.name}, ${location.street}, ${location.city}, ${location.state} ${location.postalCode ?? ''}`.trim(),
  )

  return (
    <PageShell>
      <nav aria-label="Breadcrumb" className="mb-6 text-sm">
        <Link href={basePath} className="inline-flex min-h-11 items-center text-muted hover:text-foreground">
          <span aria-hidden>←</span> All {kind === 'early_voting' ? 'early voting' : 'Election Day'}{' '}
          locations
        </Link>
      </nav>

      <PageHeader
        eyebrow={`${election.name} · ${kind === 'early_voting' ? 'Early voting' : 'Election Day'}`}
        title={location.name}
        lede={
          <>
            {location.street}
            {location.postalCode
              ? `, ${location.city}, ${location.state} ${location.postalCode}`
              : `, ${location.city}, ${location.state}`}
            {location.precincts.length > 0 && (
              <>
                {' · '}
                {location.precincts.length === 1 ? 'Precinct' : 'Precincts'}{' '}
                {location.precincts.join(', ')}
              </>
            )}
          </>
        }
        actions={
          <ButtonLink
            href={`https://www.google.com/maps/search/?api=1&query=${mapQuery}`}
            variant="secondary"
            target="_blank"
            rel="noreferrer"
          >
            Open in Maps
          </ButtonLink>
        }
      />

      {kindClosed ? (
        <div className="mb-8">
          <Alert tone="warning">
            <p className="text-base font-semibold">
              {kind === 'early_voting' ? EARLY_VOTING_CLOSED_NOTE : ELECTION_DAY_CLOSED_NOTE}
            </p>
            {kind === 'election_day' && !user && <p className="mt-1">{ELECTION_DAY_EXISTING_HINT}</p>}
          </Alert>
        </div>
      ) : reopenedForViewer ? (
        <div className="mb-8">
          <Alert tone="warning">
            <p className="text-base font-semibold">{ELECTION_DAY_REOPENED_NOTE}</p>
          </Alert>
        </div>
      ) : (
        election.shiftSignupsOpen &&
        kind === 'election_day' && (
          <div className="mb-8">
            <ElectionDayDeadlineNotice electionDate={election.electionDate} />
          </div>
        )
      )}

      <div className="mb-8">
        <Card className="flex flex-wrap items-center gap-x-10 gap-y-3">
          <Stat label="Shifts" value={String(shifts.length)} />
          {signupsClosed ? (
            <>
              <Stat label="Already filled" value={String(filledSlots)} />
              <Stat label="New sign-ups" value="Closed" />
            </>
          ) : (
            <>
              <Stat label="Seats filled" value={`${filledSlots}/${totalSlots}`} />
            </>
          )}
        </Card>
      </div>

      <ShiftBoard
        shifts={shifts.map(shift => ({ ...shift, revision: bookingRevision(shift, location) }))}
        viewer={user?.volunteerId ? 'volunteer' : user ? 'staff' : 'anonymous'}
        signInHref={`/sign-in?next=${encodeURIComponent(`${basePath}/${slug}`)}`}
        signupBlock={signupBlock}
        // Both claiming and assigning are refused server-side when an election
        // has closed, so offering the controls only produced dead buttons.
        canAssign={canManage && !signupsClosed && !closedForEveryoneNew}
        canRemove={canManage}
        signupsClosed={signupsClosed}
      />
    </PageShell>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs font-medium uppercase tracking-widest text-subtle">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">
        {value}
      </p>
    </div>
  )
}