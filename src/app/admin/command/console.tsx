'use client'

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'
import { Button, PageHeader, PageShell } from '@/components/ui'
import { observeCommandLifecycle } from '@/lib/command/lifecycle'
import type { Slot } from '@/lib/command/model'
import type { ReplacementMatch } from '@/lib/command/query'
import { COMMAND_INTERVAL_MS, createCommandSession, initialCommandSnapshot, type CommandDraft } from '@/lib/command/session'
import { controlClass, CoverageBoard, DetailPanel, displayStamp, ElectionReports, EmergencySheet, slotName, type Group } from './views'

const initial = () => initialCommandSnapshot

export function CommandConsole({ viewerId }: { viewerId: string }) {
  const session = useMemo(() => createCommandSession(viewerId), [viewerId])
  const { dashboard, detail, detailLoading, state, actionLoading, message, draft } = useSyncExternalStore(session.subscribe, session.getSnapshot, initial)
  const [group, setGroup] = useState<Group>('city')
  const [day, setDay] = useState('')
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLElement | null>(null)
  const [view, setView] = useState<'sheet' | 'reports' | 'match'>('match')
  const election = dashboard?.election

  useEffect(() => {
    const channel = typeof BroadcastChannel === 'undefined' ? undefined : new BroadcastChannel('pw-command-session')
    const shutdown = observeCommandLifecycle({
      page: document, win: window, channel,
      session: {
        pause: () => { if (root.current) root.current.hidden = true; session.pause() },
        resume: () => { if (root.current) root.current.hidden = false; void session.resume() },
        deny: () => { if (root.current) root.current.hidden = true; session.deny() },
      },
      isSignOut: (event) => event instanceof SubmitEvent && !root.current?.contains(event.target as Node) &&
        event.submitter?.textContent?.trim().toLowerCase() === 'sign out',
    })
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void session.refresh() }, COMMAND_INTERVAL_MS)
    return () => { window.clearInterval(timer); shutdown(); channel?.close() }
  }, [session])

  function open(nextView: 'sheet' | 'reports' | 'match', params: Record<string, string>) {
    if (document.activeElement instanceof HTMLElement && !document.activeElement.closest('#command-detail')) trigger.current = document.activeElement
    flushSync(() => { setView(nextView); void session.detail(nextView, params) })
    document.getElementById('command-detail-heading')?.focus()
  }

  function close() {
    session.closeDetail()
    trigger.current?.focus()
  }

  async function printSheet(date: string) {
    if (!election) return
    // Fetch the current sheet before opening the print dialog; do not print cached contacts.
    await session.detail('sheet', { election: election.id, date })
    const fresh = session.getSnapshot().detail
    if (fresh?.view !== 'sheet' || fresh.data.shifts.length === 0) return
    requestAnimationFrame(() => {
      if (document.visibilityState === 'visible' && fresh === session.getSnapshot().detail && document.getElementById('command-emergency-sheet')) {
        window.print()
      }
    })
  }

  const activeView = detail?.view ?? view
  return <PageShell>
    <PageHeader eyebrow="County operations" title="Election command center" lede="Monitor shifts, find eligible replacements and prepare emergency staffing materials." />
    <noscript><p>Live command data requires JavaScript.</p></noscript>
    <p role="status" className="sr-only">{state === 'ready' ? 'Coverage loaded.' : state === 'loading' ? 'Checking access and loading current coverage.' : ''}</p>
    {state === 'loading' && <p>Checking access and loading current coverage…</p>}
    {state === 'denied' && <p role="alert">Access ended. Reload this page after signing in again as a county administrator.</p>}
    {state === 'error' && <div className="space-y-2" role="alert">
      <p>Current coverage is unavailable. Private data is hidden until a fresh read succeeds.</p>
      <Button type="button" onClick={() => void session.refresh(undefined, true)}>Retry now</Button>
    </div>}
    <div ref={root}>
      {dashboard && <div className="space-y-6">
        <div className="flex min-w-0 flex-wrap items-end gap-3">
          {election && <label className="min-w-0 max-w-full space-y-1 font-medium"><span className="block">Election</span>
            <select className={`${controlClass} max-w-full`} value={election.id} onChange={(event) => { setDay(''); void session.refresh(event.currentTarget.value) }}>
              {dashboard.elections.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.date}{item.active ? '' : ' (archived)'}</option>)}
            </select>
          </label>}
          <Button type="button" variant="secondary" onClick={() => void session.refresh(undefined, true)}>Refresh coverage</Button>
          <Button type="button" variant="secondary" onClick={() => open('reports', {})}>Multi-election report</Button>
          {election && <Button type="button" variant="secondary" onClick={() => open('sheet', { election: election.id })}>Emergency staffing sheet</Button>}
        </div>
        <p className="text-muted">Live refresh every 15 seconds while visible. Last verified <time dateTime={dashboard.generatedAt}>{displayStamp(dashboard.generatedAt, dashboard.timeZone)}</time> · {dashboard.timeZone}.</p>
        {detail || detailLoading ? <div id="command-detail">
          <DetailPanel title={activeView === 'match' ? 'Replacement shortlist' : activeView === 'sheet' ? 'Emergency staffing sheet' : 'Multi-election report'} close={close}>
            {detailLoading && <p role="status">Checking for current data…</p>}
            {detail?.view === 'reports' && <ElectionReports data={detail.data} />}
            {detail?.view === 'sheet' && election && <EmergencySheet data={detail.data}
              selectDate={(date) => open('sheet', { election: election.id, date })}
              print={() => { if (detail.data.selectedDate) void printSheet(detail.data.selectedDate) }} />}
            {detail?.view === 'match' && election && <ReplacementPanel key={detail.data.shift.id} data={detail.data} timeZone={dashboard.timeZone} draft={draft} busy={actionLoading}
              act={(slot, volunteerId, action) => { void session.act({
                electionId: election.id, shiftId: detail.data.shift.id, revision: detail.data.revision,
                slot, volunteerId, action,
              }) }} />}
          </DetailPanel>
        </div> : null}
        {message && <p role="status" className="rounded-lg border border-line bg-surface-muted p-3">{message}</p>}
        {election ? <CoverageBoard data={dashboard} group={group} setGroup={setGroup} day={day} chooseDay={setDay}
          openMatch={(shift) => open('match', { election: election.id, shift })} /> : <p>No elections are configured.</p>}
      </div>}
    </div>
  </PageShell>
}

function ReplacementPanel({ data, timeZone, draft, busy, act }: {
  data: ReplacementMatch; timeZone: string; draft: CommandDraft | null; busy: boolean;
  act: (slot: Slot, volunteerId: string, action: 'assign' | 'draft') => void;
}) {
  const [volunteer, setVolunteer] = useState('')
  const [slot, setSlot] = useState<Slot>(data.primaryOpen > 0 ? 'primary' : 'backup')
  const slots = (['primary', 'backup'] as const).filter((role) => role === 'primary' ? data.primaryOpen > 0 : data.backupOpen > 0 && data.primary > 0)
  const candidate = data.candidates.find((person) => person.id === volunteer)
  return <div className="space-y-3">
    <p className="break-words font-medium">{data.siteName} · {displayStamp(data.shift.startsAt, timeZone)} – {displayStamp(data.shift.endsAt, timeZone)}</p>
    <p className="text-muted">Only approved, trained and credentialed volunteers with recorded availability for the full shift and no conflicting booking are shown. Eligible waitlisted volunteers are first, oldest entry first.</p>
    {!data.canAssign && <p>Enrollment or the assignment window is closed. Coordinate with a draft; this does not book the volunteer.</p>}
    {slots.length === 0 ? <p>No seat can currently receive a replacement.</p> : data.candidates.length === 0 ? <p>No eligible and available volunteers match this shift.</p> : <>
      <div className="flex min-w-0 flex-wrap items-end gap-3">
        <label className="min-w-0 max-w-full space-y-1 font-medium"><span className="block">Volunteer ({data.candidates.length} matches)</span>
          <select disabled={busy} value={volunteer} className={`${controlClass} max-w-full`} onChange={(event) => setVolunteer(event.currentTarget.value)}>
            <option value="">Select a volunteer</option>
            {data.candidates.map((person) => <option key={person.id} value={person.id}>{person.name}{person.waitlisted ? ' · Waitlisted' : ''}</option>)}
          </select>
        </label>
        <label className="min-w-0 space-y-1 font-medium"><span className="block">Open seat</span>
          <select disabled={busy} value={slot} className={controlClass} onChange={(event) => setSlot(event.currentTarget.value === 'backup' ? 'backup' : 'primary')}>
            {slots.map((role) => <option key={role} value={role}>{slotName[role]} ({role === 'primary' ? data.primaryOpen : data.backupOpen} open)</option>)}
          </select>
        </label>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={busy || !candidate || !data.canAssign} onClick={() => {
          if (candidate && window.confirm(`Assign ${candidate.name} to the ${slotName[slot].toLowerCase()} seat at ${data.siteName}?`)) act(slot, candidate.id, 'assign')
        }}>Assign volunteer</Button>
        <Button type="button" variant="secondary" disabled={busy || !candidate} onClick={() => { if (candidate) act(slot, candidate.id, 'draft') }}>Prepare email draft</Button>
      </div>
      {busy && <p role="status">Rechecking the seat and volunteer…</p>}
      {draft && draft.volunteerId === candidate?.id && draft.slot === slot && <p role="status"><a className="inline-flex min-h-11 items-center font-medium underline underline-offset-4" href={draft.url}>Open draft in mail app</a> · No message has been sent.</p>}
    </>}
  </div>
}
