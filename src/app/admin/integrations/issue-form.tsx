'use client'

import { useState } from 'react'
import { useFormStatus } from 'react-dom'

import { scopeLabels, scopes } from '@/lib/integrations/scopes'
import { issueKey, type IssueState } from './actions'

function Submit() {
  const { pending } = useFormStatus()
  return <button type="submit" disabled={pending} className="rounded border border-line-strong px-4 py-2 font-semibold">{pending ? 'Issuing…' : 'Issue key'}</button>
}

export function IssueForm() {
  // Local state only: do not send a prior plaintext secret back as action state.
  const [state, setState] = useState<IssueState>({})
  return (
    <form action={async (form) => {
      setState({})
      setState(await issueKey(form))
    }} className="space-y-4">
      <label className="block font-medium">
        Key label
        <input name="label" required maxLength={80} className="mt-1 block rounded border border-line-strong bg-surface p-2" />
      </label>
      <fieldset className="space-y-2">
        <legend className="font-medium">Allowed read scopes</legend>
        {scopes.map((scope) => <label key={scope} className="block"><input type="checkbox" name="scope" value={scope} /> {scopeLabels[scope]}</label>)}
      </fieldset>
      <Submit />
      {state.message && <p role="alert">{state.message}</p>}
      {state.key && (
        <section role="status" className="space-y-2 rounded border border-line-strong p-3">
          <p>Copy this key now and store it securely. It will not appear in the key list.</p>
          <code className="block break-all">{state.key}</code>
          <button type="button" className="underline" onClick={() => setState({})}>Hide key</button>
        </section>
      )}
    </form>
  )
}
