import { Button } from '@/components/ui'
import { coverageMap, MAP_HEIGHT, MAP_WIDTH, ready, SHORTAGE_HOURS, summarize, type CoverageStatus, type Slot } from '@/lib/command/model'
import type { Dashboard, Reports, Sheet } from '@/lib/command/query'
import { formatShiftRange } from '@/lib/time'
import type { ReactNode } from 'react'

export const controlClass = 'min-h-11 min-w-0 w-full rounded-md border border-line-strong bg-surface px-3 py-2 text-base text-foreground sm:w-auto'
const heading = 'text-xl font-semibold tracking-tight'
const panel = 'min-w-0 rounded-xl border border-line bg-surface p-4 sm:p-6'
const sub = 'text-muted'

export const slotName: Record<Slot, string> = { primary: 'Primary', backup: 'Backup' }
const coverageLabel: Record<CoverageStatus, string> = { staffed: 'Staffed', partial: 'Partial', uncovered: 'Uncovered' }
const colors: Record<CoverageStatus, string> = {
  staffed: 'border-open/50 bg-open-soft text-foreground', partial: 'border-partial/50 bg-partial-soft text-foreground', uncovered: 'border-danger/50 bg-danger-soft text-foreground',
}
const mapColors: Record<CoverageStatus, string> = { staffed: '#166534', partial: '#854d0e', uncovered: '#991b1b' }

export function displayStamp(value: string, zone: string) {
  return new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: zone }).format(new Date(value))
}

function shiftRange(shift: { startsAt: string; endsAt: string }) {
  return formatShiftRange(new Date(shift.startsAt), new Date(shift.endsAt))
}

function Status({ status }: { status: CoverageStatus }) {
  return <span className={`inline-block rounded-md border px-2 py-0.5 text-sm font-semibold ${colors[status]}`}>{coverageLabel[status]}</span>
}

function Metric({ label, value }: { label: string; value: number }) {
  return <div className="min-w-0 rounded-lg border border-line bg-surface-muted p-3">
    <dt className="break-words text-sm font-medium text-muted">{label}</dt>
    <dd className="mt-1 text-2xl font-semibold tabular-nums">{value}</dd>
  </div>
}

function Metrics({ values }: { values: readonly (readonly [string, number])[] }) {
  return <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
    {values.map(([label, value]) => <Metric key={label} label={label} value={value} />)}
  </dl>
}

type Row = Dashboard['shifts'][number]
type Site = Dashboard['sites'][number]
export type Group = 'city' | 'precinct'

function ShiftCard({ row, siteName, zone, now, openMatch }: { row: Row; siteName?: string; zone: string; now: number; openMatch: (id: string) => void }) {
  const canFind = row.primaryOpen + row.backupOpen > 0 && Date.parse(row.endsAt) > now
  return <li className="min-w-0 rounded-lg border border-line bg-surface p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div>{siteName && <p className="break-words font-semibold">{siteName}</p>}
        <p className="font-medium"><time dateTime={row.startsAt}>{displayStamp(row.startsAt, zone)}</time> – <time dateTime={row.endsAt}>{displayStamp(row.endsAt, zone)}</time></p></div>
      <Status status={row.status} />
    </div>
    <p className={`mt-2 ${sub}`}>Primary {row.primary}/{row.primaryCapacity} · Backup {row.backup}/{row.backupCapacity}</p>
    <p className={sub}>Checked in: {row.checkedIn} · No-show: {row.noShows} · Waitlist: {row.waiting}</p>
    {row.readinessReview > 0 && <p className="mt-1 font-medium">Readiness review: {row.readinessReview} assigned without confirmed approval, credential or training.</p>}
    {canFind && <Button className="mt-3" variant="secondary" type="button" onClick={() => openMatch(row.id)}
      aria-label={`Find replacements${siteName ? ` for ${siteName}` : ''}, ${displayStamp(row.startsAt, zone)}`}>Find replacements</Button>}
  </li>
}

function MapPanel({ sites, rows }: { sites: Site[]; rows: Row[] }) {
  const status = new Map<string, CoverageStatus>()
  for (const row of rows) {
    const old = status.get(row.locationId)
    if (!old || row.status === 'uncovered' || (old === 'staffed' && row.status === 'partial')) status.set(row.locationId, row.status)
  }
  const { points, missing } = coverageMap(sites)
  return <section aria-labelledby="command-map-heading" className={panel}>
    <h2 className={heading} id="command-map-heading">Coverage map</h2>
    <p className={`mt-1 ${sub}`}>Polling sites only. North is up. Each marker shows the site’s least-covered listed shift.</p>
    {points.length > 0 ? <figure className="mt-4 grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
      <svg role="img" aria-labelledby="command-map-title" aria-describedby="command-map-description" viewBox={`0 0 ${MAP_WIDTH} ${MAP_HEIGHT}`}
        className="w-full rounded-lg border border-line bg-surface-muted">
        <title id="command-map-title">Geographic plot of polling site coordinates</title>
        <desc id="command-map-description">Circles are staffed, triangles are partial, and squares are uncovered. The numbered site list gives equivalent text.</desc>
        <path d="M 28 62 V 35 l -5 7 m 5 -7 l 5 7" fill="none" stroke="currentColor" strokeWidth="2" />
        <text x="28" y="28" textAnchor="middle" fill="currentColor" fontSize="14">N</text>
        {points.map(({ site, x, y }, index) => {
          const state = status.get(site.id) ?? 'uncovered'
          const color = mapColors[state]
          return <g key={site.id} transform={`translate(${x} ${y})`}>
            <title>{`${index + 1}. ${site.name} — ${coverageLabel[state]}`}</title>
            {state === 'staffed' ? <circle r="13" fill={color} stroke="white" /> : state === 'partial'
              ? <path d="M 0 -15 L 15 13 L -15 13 Z" fill={color} stroke="white" />
              : <rect x="-12" y="-12" width="24" height="24" rx="2" fill={color} stroke="white" />}
            <text x="0" y={state === 'partial' ? '8' : '4'} textAnchor="middle" fill="white" fontSize="11" fontWeight="700">{index + 1}</text>
          </g>
        })}
      </svg>
      <figcaption className="min-w-0">
        <p className="font-medium">Marker key</p>
        <ol className="mt-2 max-h-72 list-decimal space-y-1 overflow-auto pl-7" tabIndex={0} aria-label="Polling sites on the map">
          {points.map(({ site }) => <li key={site.id} className="break-words">{site.name} · {site.city || 'City not recorded'} <span className="font-medium">— {coverageLabel[status.get(site.id) ?? 'uncovered']}</span></li>)}
        </ol>
        <p className={`mt-2 text-sm ${sub}`}>Sites at the same coordinates can overlap; the key lists every site.</p>
      </figcaption>
    </figure> : <p className="mt-4">No sites can be plotted for this selection.</p>}
    {missing.length > 0 && <div className="mt-4">
      <h3 className="font-semibold">Missing coordinates ({missing.length})</h3>
      <ul className="mt-1 list-disc space-y-1 pl-5">{missing.map((site) => <li key={site.id} className="break-words">{site.name} · {site.city || 'City not recorded'}</li>)}</ul>
    </div>}
  </section>
}

export function CoverageBoard({ data, group, setGroup, openMatch, day = '', chooseDay }: {
  data: Dashboard; group: Group; setGroup: (group: Group) => void; openMatch: (id: string) => void;
  day?: string; chooseDay?: (date: string) => void;
}) {
  const { summary, cancellations, cancellationCount, timeZone } = data
  const now = Date.parse(data.generatedAt)
  const siteMap = new Map(data.sites.map((site) => [site.id, site]))
  const displayRows = day ? data.shifts.filter((shift) => shift.date === day) : data.shifts
  const bySite = new Map<string, Row[]>()
  for (const row of displayRows) {
    const shifts = bySite.get(row.locationId)
    if (shifts) shifts.push(row)
    else bySite.set(row.locationId, [row])
  }
  const sites = data.sites.filter((site) => !day || bySite.has(site.id))
  const groupSites = new Map<string, Site[]>()
  for (const site of sites) {
    const groups = group === 'city' ? [site.city || 'City not recorded']
      : site.precincts.length ? site.precincts.map((precinct) => `Precinct ${precinct}`) : ['Precinct not recorded']
    for (const name of groups) {
      const items = groupSites.get(name)
      if (items) items.push(site)
      else groupSites.set(name, [site])
    }
  }
  const urgent = data.shifts.filter((row) => row.shortageSoon).sort((a, b) => Number(b.primaryOpen > 0) - Number(a.primaryOpen > 0) || a.startsAt.localeCompare(b.startsAt))
  const days = [...new Set(data.shifts.map((shift) => shift.date))].sort()
  return <div className="space-y-6">
    <section aria-labelledby="command-coverage-heading" className={panel}>
      <h2 className={heading} id="command-coverage-heading">Election coverage</h2>
      <div className="mt-3"><Metrics values={[
        ['Staffed shifts', summary.staffed], ['Partial shifts', summary.partial], ['Uncovered shifts', summary.uncovered],
        ['Primary seats open', summary.primaryOpen], ['Backup seats open', summary.backupOpen], ['Shortages soon', summary.shortagesSoon],
        ['Checked in', summary.checkedIn], ['No-shows', summary.noShows], ['Waitlist entries', summary.waiting], ['Cancellations', cancellationCount],
      ]} /></div>
      <p className={`mt-3 ${sub}`}>Staffed means all planned seats filled. A shift without a primary is uncovered, even with a backup. A no-show does not fill a seat. Check-ins are counted separately from bookings.</p>
    </section>
    <section aria-labelledby="command-shortages-heading" className={panel}>
      <h2 className={heading} id="command-shortages-heading">Shortages now or starting within {SHORTAGE_HOURS} hours</h2>
      <p className={`mt-1 ${sub}`}>Primary gaps first. Ended shifts are excluded.</p>
      {urgent.length ? <ul className="mt-4 grid min-w-0 gap-3 lg:grid-cols-2">{urgent.map((row) =>
        <ShiftCard key={row.id} row={row} siteName={siteMap.get(row.locationId)?.name} zone={timeZone} now={now} openMatch={openMatch} />)}</ul>
        : <p className="mt-3">No immediate shortages.</p>}
    </section>
    {chooseDay && <label className="block max-w-xs space-y-1 font-medium">
      <span>Map and site list date</span>
      <select className={controlClass} value={day} onChange={(event) => chooseDay(event.currentTarget.value)}>
        <option value="">All shift dates</option>{days.map((date) => <option key={date} value={date}>{date}</option>)}
      </select>
    </label>}
    <MapPanel sites={sites} rows={displayRows} />
    <section aria-labelledby="command-sites-heading" className={panel}>
      <h2 className={heading} id="command-sites-heading">Coverage by site</h2>
      <label className="mt-3 block max-w-xs space-y-1 font-medium"><span>Group by</span>
        <select className={controlClass} value={group} onChange={(event) => setGroup(event.currentTarget.value === 'precinct' ? 'precinct' : 'city')}>
          <option value="city">City</option><option value="precinct">Precinct</option>
        </select>
      </label>
      {group === 'precinct' && <p className={`mt-2 ${sub}`}>Sites serving multiple precincts appear in each listed precinct. Election totals count each shift once.</p>}
      {sites.length === 0 && <p className="mt-3">No polling sites with scheduled shifts for this selection.</p>}
      <div className="mt-3 space-y-2">
        {[...groupSites.entries()].sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true })).map(([name, items]) => {
          const coverage = summarize(items.flatMap((site) => bySite.get(site.id) ?? []))
          return <details key={name} className="rounded-lg border border-line">
            <summary className="min-h-11 cursor-pointer break-words p-3 font-medium">{name} <span className="font-normal text-muted">· {items.length} sites · {coverage.staffed} staffed / {coverage.partial} partial / {coverage.uncovered} uncovered</span></summary>
            <div className="space-y-4 border-t border-line p-3 sm:p-4">
              {[...items].sort((a, b) => a.name.localeCompare(b.name)).map((site) => <div key={site.id} className="min-w-0">
                <h3 className="break-words font-semibold">{site.name}</h3>
                <p className={`mb-2 break-words ${sub}`}>{site.kind === 'election_day' ? 'Election Day' : 'Early voting'} · {site.city || 'City not recorded'} · {site.precincts.length ? `Precincts ${site.precincts.join(', ')}` : 'Precinct not recorded'}</p>
                <ul className="grid gap-2 lg:grid-cols-2">{(bySite.get(site.id) ?? []).map((row) =>
                  <ShiftCard key={row.id} row={row} siteName={site.name} zone={timeZone} now={now} openMatch={openMatch} />)}</ul>
              </div>)}
            </div>
          </details>
        })}
      </div>
    </section>
    <section aria-labelledby="command-cancellations-heading" className={panel}>
      <h2 className={heading} id="command-cancellations-heading">Cancellation history</h2>
      <p className={`mt-1 ${sub}`}>Showing {cancellations.length} of {cancellationCount} recorded seat releases, newest first.</p>
      {cancellations.length > 0 && <ul className="mt-3 divide-y divide-line">{cancellations.map((entry) => <li key={entry.id} className="py-3">
        <p className="break-words font-medium">{entry.siteName ?? 'Removed or unknown site'} · {slotName[entry.slot]}</p>
        <p className={sub}>Shift: <time dateTime={entry.startsAt}>{displayStamp(entry.startsAt, timeZone)}</time> · Released: <time dateTime={entry.cancelledAt}>{displayStamp(entry.cancelledAt, timeZone)}</time></p>
      </li>)}</ul>}
    </section>
  </div>
}

export function EmergencySheet({ data, selectDate, print }: { data: Sheet; selectDate: (date: string) => void; print: () => void }) {
  const now = new Date(data.generatedAt)
  return <div>
    <div className="mb-4 flex flex-wrap items-end gap-3 print:hidden">
      {data.selectedDate && <label className="block space-y-1 font-medium"><span>Staffing sheet date</span>
        <select className={controlClass} value={data.selectedDate} onChange={(event) => selectDate(event.currentTarget.value)}>
          {data.dates.map((date) => <option key={date} value={date}>{date}</option>)}
        </select>
      </label>}
      <Button type="button" disabled={data.shifts.length === 0} onClick={print}>Print staffing sheet</Button>
    </div>
    <article id="command-emergency-sheet" className="space-y-3 rounded-lg border border-line p-4 print:rounded-none print:border-0 print:p-0">
      <p className="font-bold tracking-wide">CONFIDENTIAL — staffing operations only</p>
      <h3 className={heading}>Emergency staffing sheet: {data.election.name}</h3>
      <p>{data.selectedDate ?? 'No scheduled dates'} · {data.timeZone} · Generated {displayStamp(data.generatedAt, data.timeZone)}</p>
      <p>Contains private contact information. Keep copies controlled. Verify changes against current coverage and securely destroy copies after use.</p>
      {data.shifts.length === 0 && <p>No shifts scheduled for this date.</p>}
      {data.shifts.map((shift) => <section key={shift.id} className="border-t border-line pt-2 print:break-inside-avoid">
        <h4 className="break-words font-bold">{shift.siteName} · {shiftRange(shift)}</h4>
        <p className="break-words">Polling site: {shift.street}, {shift.city}, {shift.state}</p>
        <p>Open seats: {shift.primaryOpen} primary, {shift.backupOpen} backup</p>
        {shift.roster.length ? <ul className="list-disc pl-5">{shift.roster.map((person, index) => <li key={`${shift.id}-${index}`} className="break-words">
          {person.firstName} {person.lastName} — {slotName[person.slot]} · {person.attendance === 'checked_in' ? 'Checked in' : person.attendance === 'no_show' ? 'No-show (not counted)' : 'Pending check-in'} · {person.phone || 'No phone on file'}
          {!ready(person, now) && ` · Approval ${person.approval ?? 'not recorded'}, credential ${person.credential ?? 'not recorded'}, ${!person.trainedAt ? 'Training not recorded' : Date.parse(person.trainedAt) > +now ? 'Training not complete' : 'Trained'}`}
        </li>)}</ul> : <p>No assignments recorded.</p>}
      </section>)}
    </article>
  </div>
}

const reportMetrics = [
  ['Shifts', 'shifts'], ['Staffed', 'staffed'], ['Partial', 'partial'], ['Uncovered', 'uncovered'],
  ['Open primary', 'primaryOpen'], ['Open backup', 'backupOpen'], ['Checked in', 'checkedIn'], ['No-shows', 'noShows'],
  ['Waitlist entries', 'waiting'], ['Cancellations', 'cancellations'],
] as const

export function ElectionReports({ data }: { data: Reports }) {
  return <section aria-label="Multi-election report">
    <p className={sub}>Multi-election report as of {displayStamp(data.generatedAt, data.timeZone)} ({data.timeZone}). Includes archived elections and recorded outcomes only; it does not infer historical attendance.</p>
    {data.elections.length === 0 && <p className="mt-3">No elections to compare.</p>}
    <ul className="mt-4 grid gap-3 lg:grid-cols-2">{data.elections.map((election) => <li key={election.id} className={panel}>
      <h3 className="break-words text-lg font-semibold">{election.name}</h3>
      <p className={`mb-3 ${sub}`}>{election.date} · {election.active ? 'Active' : 'Archived'}</p>
      <dl className="grid grid-cols-2 gap-2">{reportMetrics.map(([label, key]) => <Metric key={key} label={label} value={election[key]} />)}</dl>
    </li>)}</ul>
  </section>
}

export function DetailPanel({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  return <section aria-labelledby="command-detail-heading" className={panel}>
    <header className="mb-4 flex flex-wrap items-center justify-between gap-3 print:hidden">
      <h2 className={heading} id="command-detail-heading" tabIndex={-1}>{title}</h2>
      <Button type="button" variant="secondary" onClick={close}>Close panel</Button>
    </header>
    {children}
  </section>
}
