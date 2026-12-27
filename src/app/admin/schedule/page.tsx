import { Card, ButtonLink, PageHeader, PageShell, INPUT_CLASS, Alert } from '@/components/ui'
import { requireCapability } from '@/lib/auth/dal'
import { scheduleCatalog } from '@/lib/scheduling/storage'
import { easternDateKey, easternWallClock, ELECTION_TZ } from '@/lib/time'
import { Editor, Deadlines, Site, Windows, Clone, type EditorElection } from './forms'

export const metadata = { title: 'Manage schedules' }
// One bounded notification attempt per affected volunteer, after commit.
export const maxDuration = 300

const local = (time: Date | null) => time ? easternWallClock(time).toISOString().slice(0, 16) : ''

export default async function SchedulePage({ searchParams }: PageProps<'/admin/schedule'>) {
  await requireCapability('setup.manage')
  const params = await searchParams
  const { events, sites } = await scheduleCatalog()
  const today = easternDateKey(new Date())
  const event = events.find((e) => e.id === params.election) ?? events.find((e) => e.electionDate >= today) ?? events[0]
  const site = sites.find((s) => s.id === params.site) ?? sites[0]
  const election: EditorElection | null = event ? {
    id: event.id, name: event.name, electionDate: event.electionDate,
    earlyVotingStart: event.earlyVotingStart, earlyVotingEnd: event.earlyVotingEnd,
    earlyVotingShifts: event.earlyVotingShifts, electionDayShifts: event.electionDayShifts,
    earlyDeadline: local(event.designationDeadlineEarlyVoting), dayDeadline: local(event.designationDeadlineElectionDay),
  } : null
  return (
    <PageShell>
      <PageHeader eyebrow="Owner tools" title="Manage schedules"
        lede={`Review dates, hours, seats and shared polling locations before publishing changes. All times are in ${ELECTION_TZ}.`}
        actions={<ButtonLink href="/admin/setup" variant="secondary">Election setup and enrollment</ButtonLink>} />
      <div className="space-y-6">
        {!events.length && <Alert>Import an election and its polling sites in Election setup to start.</Alert>}
        {!!(events.length || sites.length) && (
          <form action="/admin/schedule" method="get" className="flex flex-wrap items-end gap-4">
            {!!events.length && <label className="min-w-0 flex-1 text-sm font-medium">Election to manage or duplicate
              <select name="election" defaultValue={event?.id} className={`${INPUT_CLASS} mt-1`}>
                {events.map((e) => <option value={e.id} key={e.id}>{e.name} · {e.electionDate}</option>)}
              </select>
            </label>}
            {!!sites.length && <label className="min-w-0 flex-1 text-sm font-medium">Shared location to edit
              <select name="site" defaultValue={site?.id} className={`${INPUT_CLASS} mt-1`}>
                {sites.map((s) => <option value={s.id} key={s.id}>{s.name} · {s.city} · {s.kind === 'early_voting' ? 'Early voting' : 'Election Day'}</option>)}
              </select>
            </label>}
            <button type="submit" className="min-h-11 rounded-md border border-line-strong px-4 font-semibold">Load selection</button>
          </form>
        )}
        {election && (
          <>
            <Card>
              <h2 className="text-xl font-semibold">{election.name}</h2>
              <p className="mt-1 text-sm text-muted">Election Day: {election.electionDate} · Enrollment {event.shiftSignupsOpen ? 'open' : 'closed'}</p>
              {election.earlyVotingStart && <p className="text-sm text-muted">Early voting: {election.earlyVotingStart} through {election.earlyVotingEnd}</p>}
            </Card>
            {election.electionDate >= today && (
              <>
                <Editor key={`${election.id}:windows`} title="Shift windows and capacity" description="Change one date, a range, or one site. Choose an existing polling site to use it without re-importing.">
                  <Windows election={election} sites={sites} today={today} />
                </Editor>
                <Editor key={`${election.id}:deadlines`} title="Designation deadlines" description="Set or clear the displayed deadline for each voting period. This does not open or close enrollment.">
                  <Deadlines election={election} />
                </Editor>
              </>
            )}
            <Editor key={`${election.id}:clone`} title="Duplicate this election" description="Reuse its locations, shift windows, seats and skipped dates on a new calendar. No volunteer records are copied, and enrollment starts closed.">
              <Clone election={election} today={today} />
            </Editor>
          </>
        )}
        {site && (
          <Editor key={`${site.id}:site`} title={`Edit shared location: ${site.name}`} description="These directory details are shared across all elections using this location. A change to the location name, address or map coordinates notifies affected volunteers with upcoming shifts or waitlist entries.">
            <Site site={site} />
          </Editor>
        )}
      </div>
    </PageShell>
  )
}
