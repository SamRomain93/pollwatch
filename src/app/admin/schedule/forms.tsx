'use client'

import { startTransition, useActionState, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { Alert, Button, Card, INPUT_CLASS } from '@/components/ui'
import type { ScheduleSite } from '@/lib/scheduling/planner'
import { applySchedule, previewSchedule, type PreviewResult } from './actions'

type Preview = NonNullable<Extract<PreviewResult, { ok: true }>['data']>
export type EditorElection = {
  id: string
  name: string
  electionDate: string
  earlyVotingStart: string | null
  earlyVotingEnd: string | null
  earlyVotingShifts: { start: string; end: string }[]
  electionDayShifts: { start: string; end: string }[]
  earlyDeadline: string
  dayDeadline: string
}
const GRID = 'grid gap-3 sm:grid-cols-2'
const control = `${INPUT_CLASS} mt-1`

function Field({ label, ...props }: ComponentProps<'input'> & { label: string }) {
  return <label className="block min-w-0 text-sm font-medium">{label}<input className={control} {...props} /></label>
}

function Confirm({ preview, back }: { preview: Preview; back: () => void }) {
  const [state, confirm, saving] = useActionState(applySchedule, null)
  const review = preview.review
  if (state?.ok) return (
    <div className="space-y-4">
      <Alert tone={state.data?.followUp.length ? 'warning' : 'success'}>{state.message}</Alert>
      {!!state.data?.followUp.length && (
        <div>
          <p className="font-semibold">Contact these volunteers directly.</p>
          <ul className="list-disc space-y-1 pl-5">
            {state.data.followUp.map((id, i) => (
              <li key={id}><a className="text-accent underline" href={`/admin/volunteers/${id}`}>Volunteer record {i + 1}</a></li>
            ))}
          </ul>
        </div>
      )}
      <a className="text-accent underline" href="/admin/schedule">Back to schedule management</a>
    </div>
  )
  return (
    <form action={confirm} className="space-y-4" aria-label="Confirm schedule changes">
      <input type="hidden" name="receipt" value={preview.receipt} />
      <input type="hidden" name="draft" value={JSON.stringify(preview.draft)} />
      <section className="space-y-3" aria-label="Server preview" aria-live="polite">
        <h3 className="text-lg font-semibold">Review: {review.title}</h3>
        <p>{review.added} shifts added · {review.updated} updated · {review.closed} closed</p>
        <p>{review.released} assignments released · {review.removedFromWaitlist} waitlist entries removed · {review.recipients} people to notify</p>
        {!!review.released && <Alert tone="warning">Released volunteers are not automatically assigned to another shift. The cancellation is retained in history.</Alert>}
        <ul className="max-h-80 list-disc space-y-1 overflow-y-auto break-words pl-5 text-sm text-muted" tabIndex={0} aria-label="Change details">
          {review.details.map((d, i) => <li key={i}>{d}</li>)}
        </ul>
        {review.totalDetails > review.details.length && (
          <p className="text-sm text-muted">Showing {review.details.length} of {review.totalDetails} entries. Review smaller batches for a full itemized list.</p>
        )}
        <p className="text-sm text-muted">This preview expires after 15 minutes. If any relevant data changes, you will need a new preview.</p>
      </section>
      {state && !state.ok && <Alert tone="error">{state.message}</Alert>}
      <div className="flex flex-wrap gap-3">
        <Button type="button" variant="secondary" onClick={back} disabled={saving}>Back to edits</Button>
        <Button type="submit" disabled={saving}>{saving ? 'Applying…' : review.recipients ? 'Apply and send notices' : 'Apply changes'}</Button>
      </div>
    </form>
  )
}

export function Editor({ title, description, children }: { title: string; description: string; children?: ReactNode }) {
  const [result, preview, pending] = useActionState(previewSchedule, null)
  const [dismissed, setDismissed] = useState<string | null>(null)
  const review = result?.ok && result.data && result.data.receipt !== dismissed ? result.data : null
  return (
    <Card className="space-y-4">
      <h2 className="text-xl font-semibold">{title}</h2>
      <p className="text-sm text-muted">{description}</p>
      <form action={preview} hidden={!!review} aria-label={`Preview ${title}`} onSubmit={(event) => {
        // Keep the draft inputs in place when going back from the server review.
        event.preventDefault()
        const form = new FormData(event.currentTarget)
        startTransition(() => preview(form))
      }}>
        <fieldset disabled={pending} className="space-y-4">
          {children}
          {result && !result.ok && <Alert tone="error">{result.message}</Alert>}
          <Button type="submit" variant="secondary" disabled={pending}>{pending ? 'Checking…' : 'Preview changes'}</Button>
        </fieldset>
      </form>
      {review && <Confirm key={review.receipt} preview={review} back={() => setDismissed(review.receipt)} />}
    </Card>
  )
}

export function Site({ site }: { site: ScheduleSite }) {
  return (
    <>
      <input type="hidden" name="op" value="site" />
      <input type="hidden" name="locationId" value={site.id} />
      <div className={GRID}>
        <Field name="name" label="Location name" required defaultValue={site.name} maxLength={160} />
        <Field name="street" label="Street address" required defaultValue={site.street} maxLength={160} />
        <Field name="city" label="City" required defaultValue={site.city} maxLength={160} />
        <Field name="state" label="State" required defaultValue={site.state} maxLength={2} />
        <Field name="postalCode" label="ZIP code (optional)" defaultValue={site.postalCode ?? ''} maxLength={10} />
        {site.kind === 'election_day' && <Field name="precincts" label="Precinct codes (separate with spaces)" defaultValue={site.precincts.join(' ')} />}
        <Field name="latitude" label="Latitude (optional)" inputMode="decimal" defaultValue={site.latitude ?? ''} />
        <Field name="longitude" label="Longitude (optional)" inputMode="decimal" defaultValue={site.longitude ?? ''} />
      </div>
    </>
  )
}

function DeadlineFields({ early, day, hasEarly }: { early: string; day: string; hasEarly: boolean }) {
  return (
    <div className={GRID}>
      {hasEarly && <Field type="datetime-local" name="earlyDeadline" label="Early voting designation deadline" defaultValue={early} />}
      <Field type="datetime-local" name="dayDeadline" label="Election Day designation deadline" defaultValue={day} />
    </div>
  )
}

export function Deadlines({ election }: { election: EditorElection }) {
  return (
    <>
      <input type="hidden" name="op" value="deadline" />
      <input type="hidden" name="electionId" value={election.id} />
      <DeadlineFields early={election.earlyDeadline} day={election.dayDeadline} hasEarly={!!election.earlyVotingStart} />
    </>
  )
}

export function Clone({ election, today }: { election: EditorElection; today: string }) {
  return (
    <>
      <input type="hidden" name="op" value="clone" />
      <input type="hidden" name="electionId" value={election.id} />
      <div className={GRID}>
        <Field name="name" label="New election name" required maxLength={160} />
        <Field name="slug" label="New URL slug" required maxLength={80} pattern="[a-z0-9]+(-[a-z0-9]+)*" />
        <Field type="date" name="electionDate" label="New Election Day" min={today} required />
        {election.earlyVotingStart && <Field type="date" name="earlyVotingStart" label="New early voting start (optional)" min={today} />}
      </div>
      {election.earlyVotingStart && <p className="text-sm text-muted">Without a new early start, early voting shifts by the same number of days as Election Day.</p>}
      <DeadlineFields early="" day="" hasEarly={!!election.earlyVotingStart} />
    </>
  )
}

const seedWindows = (windows: EditorElection['earlyVotingShifts']) =>
  (windows.length ? windows : [{ start: '', end: '' }]).slice(0, 24).map((w, i) => ({ id: i, ...w }))

function SeatFields({ prefix, i }: { prefix: 'window' | 'resize'; i?: number }) {
  const suffix = i === undefined ? '' : ` for window ${i + 1}`
  return (
    <>
      <Field type="number" name={prefix === 'window' ? 'windowPrimary' : 'primaryCapacity'} label={`Primary seats${suffix}`} required min={1} max={100} defaultValue={1} />
      <Field type="number" name={prefix === 'window' ? 'windowBackup' : 'backupCapacity'} label={`Backup seats${suffix}`} required min={0} max={100} defaultValue={1} />
    </>
  )
}

export function Windows({ election, sites, today }: { election: EditorElection; sites: ScheduleSite[]; today: string }) {
  const [kind, setKind] = useState<'election_day' | 'early_voting'>(election.earlyVotingEnd && election.earlyVotingEnd >= today ? 'early_voting' : 'election_day')
  const [mode, setMode] = useState<'replace' | 'resize' | 'close' | 'relocate'>('replace')
  const early = kind === 'early_voting'
  const [windows, setWindows] = useState(() => seedWindows(early ? election.earlyVotingShifts : election.electionDayShifts))
  const seq = useRef(24)
  const first = early ? election.earlyVotingStart! : election.electionDate
  const last = early ? election.earlyVotingEnd! : election.electionDate
  const min = first < today ? today : first
  return (
    <>
      <input type="hidden" name="op" value="windows" />
      <input type="hidden" name="electionId" value={election.id} />
      <div className={GRID}>
        <label className="block min-w-0 text-sm font-medium">Voting period
          <select name="kind" className={control} value={kind} onChange={(e) => {
            const next = e.target.value as typeof kind
            setKind(next)
            setWindows(seedWindows(next === 'election_day' ? election.electionDayShifts : election.earlyVotingShifts))
          }}>
            {election.earlyVotingEnd && election.earlyVotingEnd >= today && <option value="early_voting">Early voting</option>}
            <option value="election_day">Election Day</option>
          </select>
        </label>
        <label className="block min-w-0 text-sm font-medium">Polling site
          <select name="locationId" className={control} key={kind} required={mode === 'relocate'}>
            <option value="">{mode === 'relocate' ? 'Choose the original site' : 'All sites already used in this voting period'}</option>
            {sites.filter((s) => s.kind === kind).map((s) => <option value={s.id} key={s.id}>{s.name} · {s.city}</option>)}
          </select>
        </label>
      </div>
      <div className={GRID} key={`${kind}:dates`}>
        <Field type="date" name="from" label="First date (or only date)" required min={min} max={last} defaultValue={min} />
        <Field type="date" name="through" label="Last date (optional)" min={min} max={last} />
      </div>
      <label className="block min-w-0 text-sm font-medium">Change type
        <select name="mode" className={control} value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
          <option value="replace">Set shift hours and seats</option>
          <option value="resize">Change seats without changing hours</option>
          <option value="relocate">Move shifts to another site</option>
          <option value="close">Close every shift in the selection</option>
        </select>
      </label>
      {mode === 'relocate' && (
        <label className="block min-w-0 text-sm font-medium">Destination site
          <select name="newLocationId" defaultValue="" className={control} key={kind} required>
            <option value="">Choose a different site</option>
            {sites.filter((s) => s.kind === kind).map((s) => <option value={s.id} key={s.id}>{s.name} · {s.city}</option>)}
          </select>
          <span className="mt-1 block text-muted">Assignments and waitlist entries move with their shifts.</span>
        </label>
      )}
      {(mode === 'replace' || mode === 'resize') && (
        <div className="space-y-3">
          <label className="flex min-h-11 items-center gap-2 text-sm font-medium"><input type="checkbox" name="skipWeekends" /> Close Saturdays and Sundays in the selected range</label>
          <Field name="holidays" label="Holiday closure dates (optional; YYYY-MM-DD separated by spaces)" placeholder="2030-05-27" />
          <p className="text-sm text-muted">Exclusions close existing shifts on those dates. Setting new hours can add shifts on any other selected date.</p>
        </div>
      )}
      {mode === 'close' && <Alert tone="warning">Future assignments and waitlist entries in this selection are canceled when applied. Started shifts and recorded attendance are protected.</Alert>}
      {mode === 'resize' && <div className={GRID}><SeatFields prefix="resize" /></div>}
      {mode === 'replace' && (
        <div className="space-y-3" key={`${kind}:windows`}>
          <p className="text-sm text-muted">Starting values are period defaults, not the hours or seats currently saved for the selected site. Compare the actual changes in the preview.</p>
          {windows.map((w, i) => (
            <div key={w.id} className="grid items-end gap-3 rounded-lg border border-line p-3 sm:grid-cols-2 lg:grid-cols-5">
              <Field type="time" name="windowStart" label={`Window ${i + 1} start`} required defaultValue={w.start} />
              <Field type="time" name="windowEnd" label={`Window ${i + 1} end`} required defaultValue={w.end} />
              <SeatFields prefix="window" i={i} />
              {windows.length > 1 && <Button type="button" variant="ghost" aria-label={`Remove window ${i + 1}`} onClick={() => setWindows(windows.filter((item) => item.id !== w.id))}>Remove</Button>}
            </div>
          ))}
          <Button type="button" variant="secondary" disabled={windows.length >= 24} onClick={() => {
            const id = seq.current++
            setWindows([...windows, { id, start: '', end: '' }])
          }}>Add a window</Button>
        </div>
      )}
    </>
  )
}
