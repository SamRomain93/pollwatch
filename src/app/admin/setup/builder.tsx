'use client'

import { useActionState, useRef, useState, type FormEvent } from 'react'
import { changeSignups, importSchedule } from '../actions'
import { Alert, Button, Card, INPUT_CLASS } from '@/components/ui'
import { reviewDraft } from '@/lib/setup/preview'
import { ELECTION_TZ } from '@/lib/time'
import { Locations, useLocationState } from './locations'

export function Enrollment({ id, name, open }: { id: string; name: string; open: boolean }) {
  const [result, action, busy] = useActionState(changeSignups, null)
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="electionId" value={id} />
      <input type="hidden" name="open" value={open ? 'no' : 'yes'} />
      <Button
        variant="secondary"
        disabled={busy}
        aria-label={`${open ? 'Close' : 'Open'} sign-ups for ${name}`}
      >
        {busy ? 'Updating…' : open ? 'Close sign-ups' : 'Open sign-ups'}
      </Button>
      {result && <Alert tone={result.ok ? 'success' : 'error'}>{result.message}</Alert>}
    </form>
  )
}

function Windows({ prefix }: { prefix: 'day' | 'early' }) {
  const seq = useRef(1)
  const [windows, setWindows] = useState([0])
  return (
    <div className="space-y-3">
      {windows.map((id, i) => (
        <div key={id} className="flex flex-wrap items-end gap-3">
          <label className="min-w-0 flex-1 text-sm font-medium">
            Shift {i + 1} start
            <input required type="time" name={prefix + 'Start'} className={INPUT_CLASS} />
          </label>
          <label className="min-w-0 flex-1 text-sm font-medium">
            End
            <input required type="time" name={prefix + 'End'} className={INPUT_CLASS} />
          </label>
          {windows.length > 1 && (
            <Button
              variant="ghost"
              type="button"
              aria-label={`Remove shift ${i + 1}`}
              onClick={() => setWindows(windows.filter((x) => x !== id))}
            >
              Remove
            </Button>
          )}
        </div>
      ))}
      <Button
        type="button"
        variant="secondary"
        disabled={windows.length >= 24}
        onClick={() => setWindows([...windows, seq.current++])}
      >
        Add another shift
      </Button>
      <label className="block text-sm font-medium">
        Designation deadline (optional, for display only)
        <input
          type="datetime-local"
          name={prefix + 'Deadline'}
          className={`${INPUT_CLASS} mt-1 max-w-sm`}
        />
      </label>
    </div>
  )
}

type Preview = ReturnType<typeof reviewDraft>
function Review({ draft, back }: { draft: Preview | null; back: () => void }) {
  const [result, action, busy] = useActionState(importSchedule, null)
  if (result?.ok)
    return (
      <div className="space-y-4">
        <Alert tone="success">
          {result.message} Use the elections list above when ready to open them.
        </Alert>
        <a className="text-accent underline" href="./setup">
          Add another election
        </a>
      </div>
    )
  const event = draft?.plan.cycles[0].values
  return (
    <form action={action} hidden={!draft} className="space-y-5">
      <input type="hidden" name="schedule" value={draft?.payload ?? ''} />
      {draft && event && (
        <>
          <Card>
            <p className="text-xs font-semibold uppercase tracking-widest text-subtle">
              Review before saving
            </p>
            <h3 className="mt-2 text-2xl font-semibold">{event.name}</h3>
            <p className="mt-2 text-muted">
              {event.electionDate} · {event.kind} · {ELECTION_TZ}
            </p>
            <p className="mt-1 break-all text-sm text-muted">/polling-locations/{event.slug}</p>
            <p className="mt-5 font-semibold">
              {draft.plan.shiftCount} shifts across{' '}
              {draft.plan.sites.election_day.length + draft.plan.sites.early_voting.length} location
              rows
            </p>
            {(['early_voting', 'election_day'] as const).map((kind) => {
              const early = kind === 'early_voting'
              const sites = draft.plan.sites[kind]
              const ranges = early ? event.earlyVotingShifts : event.electionDayShifts
              const deadline = early
                ? event.designationDeadlineEarlyVoting
                : event.designationDeadlineElectionDay
              return sites.length ? (
                <div key={kind} className="mt-4 border-t border-line pt-4">
                  <h4 className="font-semibold">
                    {early
                      ? `Early voting: ${event.earlyVotingStart} through ${event.earlyVotingEnd}`
                      : 'Election Day'}
                  </h4>
                  <p>{ranges.map((t) => `${t.start} to ${t.end}`).join(' · ')}</p>
                  {deadline && (
                    <p>
                      Designation deadline:{' '}
                      {deadline.toLocaleString('en-US', { timeZone: ELECTION_TZ })}
                    </p>
                  )}
                  <ul className="mt-3 max-h-64 divide-y divide-line overflow-y-auto rounded-md border border-line text-sm">
                    {sites.map((site) => (
                      <li className="break-words px-3 py-2" key={site.slug}>
                        <strong>{site.name}</strong> ({site.slug})<br />
                        {site.street}, {site.city}, {site.state} {site.postalCode}
                        {site.precincts.length > 0 && (
                          <div>Precincts: {site.precincts.join(', ')}</div>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null
            })}
          </Card>
          <Alert>
            Saving creates a visible election with sign-ups closed. It does not send email, import
            people or replace an existing schedule. Double-check dates and sites first.
          </Alert>
        </>
      )}
      {result && <Alert tone="error">{result.message}</Alert>}
      <Button disabled={busy || !draft}>
        {busy ? 'Saving…' : 'Create election with sign-ups closed'}
      </Button>
      <Button variant="ghost" type="button" disabled={busy} onClick={back}>
        Back to edit
      </Button>
    </form>
  )
}

export function Builder() {
  const defaultState = useLocationState()
  const [early, setEarly] = useState(false)
  const [draft, setDraft] = useState<Preview | null>(null)
  const [issue, setIssue] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)
  const [revision, setRevision] = useState(0)
  function review(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const fields = new FormData(e.currentTarget)
    if (fields.has('busy')) {
      setIssue('Finish adding or cancel the open location entry first.')
      return
    }
    try {
      setDraft(reviewDraft(fields, defaultState))
      setIssue('')
      heading.current?.focus()
    } catch (err) {
      setIssue((err as Error).message)
    }
  }
  return (
    <section className="mt-10 max-w-3xl space-y-5">
      <h2 ref={heading} tabIndex={-1} className="text-2xl font-semibold">
        {draft ? 'Confirm your schedule' : 'New election'}
      </h2>
      <form hidden={!!draft} method="post" onSubmit={review} className="space-y-5">
        <Card>
          <div className="space-y-4">
            <h3 className="text-xl font-semibold">1. Election details</h3>
            <label className="block font-medium">
              Election name
              <input
                name="name"
                maxLength={160}
                required
                placeholder="City general election"
                className={INPUT_CLASS}
              />
            </label>
            <div className="grid gap-4 sm:grid-cols-2">
              <label>
                Election date
                <input name="date" type="date" required className={INPUT_CLASS} />
              </label>
              <label>
                Election type
                <select name="kind" className={INPUT_CLASS} defaultValue="general">
                  <option value="general">General</option>
                  <option value="primary">Primary</option>
                  <option value="municipal">Municipal</option>
                  <option value="special">Special</option>
                </select>
              </label>
            </div>
            <label className="block">
              URL slug (optional)
              <input
                className={INPUT_CLASS}
                name="slug"
                maxLength={80}
                placeholder="Generated from name and date"
              />
            </label>
          </div>
        </Card>
        <Card>
          <div className="space-y-6">
            <div>
              <h3 className="text-xl font-semibold">2. Election Day</h3>
              <p className="mt-2 text-muted">
                Use {ELECTION_TZ} time. Each location gets the same shifts, with one primary and one
                backup per shift.
              </p>
            </div>
            <Windows prefix="day" />
            <Locations prefix="day" />
          </div>
        </Card>
        <Card>
          <label className="flex min-h-11 items-center gap-3 text-xl font-semibold">
            <input
              className="size-5"
              type="checkbox"
              name="early"
              checked={early}
              onChange={(e) => setEarly(e.target.checked)}
            />
            3. Include early voting
          </label>
          <fieldset hidden={!early} disabled={!early} className="mt-4 min-w-0 space-y-5">
            <p>Repeat these shifts every day, including weekends, through the last date.</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <label>
                First day
                <input name="first" type="date" required className={INPUT_CLASS} />
              </label>
              <label>
                Last day
                <input name="last" type="date" required className={INPUT_CLASS} />
              </label>
            </div>
            <Windows prefix="early" />
            <Locations prefix="early" />
          </fieldset>
        </Card>
        {issue && <Alert tone="error">{issue}</Alert>}
        <Button>Review locations and shifts</Button>
      </form>
      <Review
        key={revision}
        draft={draft}
        back={() => {
          setRevision(revision + 1)
          setDraft(null)
          heading.current?.focus()
        }}
      />
    </section>
  )
}
