"use client"

import { useActionState, type ReactNode } from 'react'
import { Alert, Button, INPUT_CLASS } from '@/components/ui'
import { importConfirm, importPreview, type CrewState } from './actions'

export function CrewForm({ action, children, className }: {
  action: (state: CrewState, data: FormData) => Promise<CrewState>
  children: ReactNode
  className?: string
}) {
  const [state, submit, pending] = useActionState(action, {})
  return <form action={submit} className={className ?? 'space-y-3'}>
    <fieldset disabled={pending} className="space-y-3">
      <legend className="sr-only">Crew action</legend>
      {children}
    </fieldset>
    {pending && <p role="status">Working…</p>}
    {state.error && <Alert tone="error">{state.error}</Alert>}
    {state.message && <Alert tone="success">{state.message}</Alert>}
  </form>
}

export function ImportCsv({ policyRevision }: { policyRevision: string }) {
  const [state, preview, pending] = useActionState(importPreview, {})
  const ready = state.rows?.filter(row => row.status === 'ready').length ?? 0
  return <div className="space-y-4">
    <form action={preview} className="space-y-3">
      <input type="hidden" name="policyRevision" value={policyRevision} />
      <label className="block font-medium" htmlFor="crew-csv">Consented contacts CSV</label>
      <input id="crew-csv" type="file" name="file" accept=".csv,text/csv" required disabled={pending} className={INPUT_CLASS} />
      <Button type="submit" variant="secondary" disabled={pending}>{pending ? 'Reading CSV…' : 'Preview CSV'}</Button>
    </form>
    {state.error && <Alert tone="error">{state.error}</Alert>}
    {state.rows && <div className="space-y-3">
      <p role="status" className="font-medium">{ready} ready; {state.rows.length - ready} skipped</p>
      <ul className="max-h-80 divide-y divide-line overflow-auto rounded-lg border border-line" aria-label="CSV preview">
        {state.rows.map(row => <li key={row.line} className="px-3 py-2 [overflow-wrap:anywhere]">
          <p>Line {row.line} · <strong>{row.firstName} {row.lastName}</strong> {row.email && `(${row.email})`}</p>
          <p className="text-muted">{row.reason ?? 'Ready to import'}</p>
          {row.status === 'ready' && <details className="text-muted">
            <summary className="flex min-h-11 cursor-pointer items-center underline underline-offset-4">Review original consent</summary>
            <time dateTime={row.consentAt}>{row.consentAt}</time>
            <p className="whitespace-pre-wrap">{row.consentText}</p>
          </details>}
        </li>)}
      </ul>
      {state.receipt && state.source && <ConfirmImport key={state.receipt} receipt={state.receipt} source={state.source}
        policyRevision={policyRevision} ready={ready} pending={pending} />}
    </div>}
  </div>
}

function ConfirmImport({ receipt, source, policyRevision, ready, pending }: {
  receipt: string; source: string; policyRevision: string; ready: number; pending: boolean
}) {
  const [state, confirm, saving] = useActionState(importConfirm, {})
  if (state.message) return <Alert tone="success">{state.message}</Alert>
  return <form action={confirm} className="space-y-3">
    <input type="hidden" name="receipt" value={receipt} />
    <input type="hidden" name="source" value={source} />
    <input type="hidden" name="policyRevision" value={policyRevision} />
    <label className="flex min-h-11 items-start gap-3 rounded-lg border border-line p-3">
      <input name="attested" type="checkbox" required className="mt-1 size-5 shrink-0" />
      <span>I verified that each ready contact explicitly agreed to email account or election invitations from this organizer, with the date and wording shown. I checked the original consent records, not just the CSV. This is not voter eligibility, SMS consent, or interest-list enrollment.</span>
    </label>
    <Button type="submit" disabled={saving || pending}>{saving ? 'Confirming…' : `Import ${ready} contacts`}</Button>
    {state.error && <Alert tone="error">{state.error}</Alert>}
  </form>
}
