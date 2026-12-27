'use client'

import { useActionState, useState } from 'react'
import { Button, Card, INPUT_CLASS } from '@/components/ui'
import type { Limits } from '@/lib/admin/retention'
import { retentionAction } from './actions'

export function RetentionForms({settings}:{settings:Limits}) {
  const [result,submit,busy] = useActionState(retentionAction,null)
  const [mode,setMode] = useState('policy')
  const [email,setEmail] = useState('')
  const [version,reset] = useState(0)
  return <div className="space-y-8">
    <Card>
      <form action={submit} className="space-y-5" key={JSON.stringify(settings)}>
        <h2 className="text-xl font-semibold">Retention periods</h2>
        <p>Enter 30 to 3,650 days or 0 to keep records until manual deletion. Check applicable recordkeeping rules first.</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <label>Days after interest signup<input type="number" required name="interests" defaultValue={settings.interests} min="0" max="3650" className={INPUT_CLASS}/></label>
          <label>Days after last activity<input type="number" required name="volunteers" defaultValue={settings.volunteers} min="0" max="3650" className={INPUT_CLASS}/></label>
        </div>
        <label className="flex min-h-11 items-center gap-3"><input type="checkbox" name="automatic" defaultChecked={settings.automatic}/>Allow the scheduled job to permanently remove expired records</label>
        <p className="text-sm text-muted">A server scheduler is required. Each run clears expired interest form rate-limit records, even when automatic removal is off. If enabled, automatic removal also deletes up to 250 expired records from each list per run.</p>
        <Button disabled={busy} name="op" value="save">Save policy</Button>
        <p role="status">{result?.message}</p>
      </form>
    </Card>
    <Card>
      <h2 className="text-xl font-semibold">Review a deletion</h2>
      <p className="my-3">Admin accounts, volunteer records linked to upcoming elections and scheduled duties are protected. Reassign responsibilities before processing a request. Downloaded copies, provider records and backups need separate handling.</p>
      <label>Selection<select className={INPUT_CLASS} value={mode} disabled={busy} onChange={e=>{setMode(e.target.value);reset(n=>n+1)}}>
        <option value="policy">Expired records under the saved policy</option><option value="single">One verified email, regardless of age</option>
      </select></label>
      {mode==='single' && <label>Email address<input type="email" autoComplete="off" disabled={busy} value={email} onChange={e=>{setEmail(e.target.value);reset(n=>n+1)}} className={INPUT_CLASS}/></label>}
      <Review key={version+':'+JSON.stringify(settings)} mode={mode} email={email}/>
    </Card>
  </div>
}
function Review({mode,email}:{mode:string;email:string}) {
  const [result,submit,busy] = useActionState(retentionAction,null)
  const receipt = result?.ok ? result.data : undefined
  return <form action={submit} className="mt-5 space-y-4">
    <input type="hidden" name="mode" value={mode}/><input type="hidden" name="email" value={email}/>
    <Button disabled={busy || (mode==='single' && !email)} variant="secondary" name="op" value="preview" formNoValidate>Preview records</Button>
    <div role="status">{result?.message}{receipt && <p>This batch: {receipt.volunteers} volunteer accounts or profiles, {receipt.interests} interest records.</p>}</div>
    {receipt && receipt.interests+receipt.volunteers>0 && <>
      <p>This permanently removes the selected records, including linked volunteer logins, assignments, waitlists and history. Email blocks, invitation opt-outs and SMS stops are kept to prevent unwanted messages. There is no undo.</p>
      <input type="hidden" name="receipt" value={receipt.receipt}/>
      <label>Type DELETE to confirm<input autoComplete="off" name="confirm" required pattern="DELETE" className={INPUT_CLASS}/></label>
      <Button name="op" value="erase" variant="danger" disabled={busy}>Permanently delete this batch</Button>
    </>}
  </form>
}
