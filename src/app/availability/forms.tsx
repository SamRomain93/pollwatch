"use client"

import { useActionState, useState } from 'react'
import { Alert, Button, INPUT_CLASS } from '@/components/ui'
import { INVITE_CONSENT, MAX_WINDOWS } from '@/lib/crew/workflow'
import { saveAvailability, saveEmailPreference } from './actions'

type Window = { date: string; start: string; end: string }
const empty: Window = { date: '', start: '', end: '' }

export function AvailabilityForm({ electionId, saved, today, lastDate }: { electionId: string; saved: Window[]; today: string; lastDate: string }) {
  const [state, action, pending] = useActionState(saveAvailability, {})
  const [windows, setWindows] = useState(() => (saved.length ? saved : [empty]).map((window, key) => ({ key, ...window })))
  const change = (key: number, field: keyof Window, value: string) => setWindows(current => current.map(window => window.key === key ? { ...window, [field]: value } : window))
  return <form action={action} className="space-y-4">
    <input type="hidden" name="electionId" value={electionId} />
    <fieldset className="space-y-3" disabled={pending}>
      <legend className="sr-only">Availability windows</legend>
      {windows.map((window, index) => <div key={window.key} className="grid gap-2 rounded-lg border border-line p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
        <label>Date<span className="sr-only"> for window {index + 1}</span><input className={INPUT_CLASS} name="day" type="date" min={today} max={lastDate} value={window.date} onChange={e => change(window.key, 'date', e.target.value)} /></label>
        <label>Start time<span className="sr-only"> for window {index + 1}</span><input className={INPUT_CLASS} name="start" type="time" value={window.start} onChange={e => change(window.key, 'start', e.target.value)} /></label>
        <label>End time<span className="sr-only"> for window {index + 1}</span><input className={INPUT_CLASS} name="end" type="time" value={window.end} onChange={e => change(window.key, 'end', e.target.value)} /></label>
        <Button type="button" variant="ghost" onClick={() => setWindows(current => current.filter(w => w.key !== window.key))}>Remove<span className="sr-only"> window {index + 1}</span></Button>
      </div>)}
      {!windows.length && <p className="text-muted">Saving now clears your upcoming availability.</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" disabled={windows.length >= MAX_WINDOWS} onClick={() => setWindows(current => [...current, { ...empty, key: (current.at(-1)?.key ?? -1) + 1 }])}>Add a time window</Button>
        <Button type="submit">{pending ? 'Saving…' : 'Save availability'}</Button>
      </div>
    </fieldset>
    {state.error && <Alert tone="error">{state.error}</Alert>}
    {state.message && <Alert tone="success">{state.message}</Alert>}
  </form>
}

export function InvitePreference({ enabled }: { enabled: boolean }) {
  const [state, action, pending] = useActionState(saveEmailPreference, {})
  return <form action={action} className="space-y-4">
    {enabled ? <p>Invitation emails are enabled. This does not change messages about assignments you already hold.</p> :
      <label className="flex min-h-11 items-start gap-3">
        <input type="checkbox" name="consent" required className="mt-1 size-5 shrink-0" />
        <span>{INVITE_CONSENT}</span>
      </label>}
    <Button type="submit" name="operation" value={enabled ? 'disable' : 'enable'} disabled={pending} variant="secondary">
      {pending ? 'Saving…' : enabled ? 'Turn invitation emails off' : 'Opt in to invitation emails'}
    </Button>
    {state.error && <Alert tone="error">{state.error}</Alert>}
    {state.message && <Alert tone="success">{state.message}</Alert>}
  </form>
}
