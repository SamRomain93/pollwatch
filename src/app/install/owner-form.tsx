'use client'

import { useActionState } from 'react'
import { passwordHint } from '@/lib/auth/password-rules'
import { ELECTION_TZ } from '@/lib/time'
import { createOwner } from './actions'

const input = 'min-h-11 w-full rounded-md border border-line bg-surface px-3 py-2'

export function OwnerForm() {
  const [state, action, pending] = useActionState(createOwner, {})
  return (
    <form action={action} className="grid gap-4" aria-describedby="owner-secret-note">
      <p id="owner-secret-note" className="text-sm text-muted">Use the private token set by your server operator. It is not your password and must not be included in a link.</p>
      {state.error && <p role="alert" className="rounded-md border border-line p-3">{state.error}</p>}
      <label className="grid gap-1">
        Setup token
        <input className={input} name="setupToken" type="password" required minLength={43} maxLength={128} autoComplete="off" spellCheck={false} />
      </label>
      <fieldset className="grid gap-3 rounded-lg border border-line p-4">
        <legend className="px-1 font-semibold">Your public site</legend>
        <p className="text-sm text-muted">Shown to volunteers. You can edit these details later. Schedule time zone: <strong>{ELECTION_TZ}</strong>.</p>
        <label className="grid gap-1">Organization name
          <input className={input} name="organization" maxLength={120} required autoComplete="off" placeholder="County party or committee name" />
          <span className="text-sm text-muted">Use a short name without commas or quotation marks.</span>
        </label>
        <div className="grid grid-cols-[minmax(0,1fr)_5rem] gap-3">
          <label className="grid gap-1">County or jurisdiction
            <input className={input} name="jurisdiction" maxLength={120} required autoComplete="off" />
          </label>
          <label className="grid gap-1">State
            <input className={`${input} uppercase`} name="state" minLength={2} maxLength={2} required autoComplete="off" pattern="[A-Za-z]{2}" />
          </label>
        </div>
        <label className="grid gap-1">Public contact email
          <input className={input} name="publicEmail" type="email" required maxLength={254} autoComplete="off" />
          <span className="text-sm text-muted">Use a shared inbox for volunteer questions.</span>
        </label>
      </fieldset>
      <h2 className="font-semibold">Private owner account</h2>
      <label className="grid gap-1">
        Owner username
        <input className={input} name="username" required autoComplete="username" minLength={4} maxLength={32} pattern="[a-zA-Z0-9._\-]{4,32}" aria-describedby="owner-username-help" />
        <span id="owner-username-help" className="text-sm text-muted">4–32 letters, numbers, dots, underscores, or hyphens.</span>
      </label>
      <label className="grid gap-1">
        Recovery email (optional, not published)
        <input className={input} name="email" type="email" maxLength={160} autoComplete="email" aria-describedby="recovery-info" />
      </label>
      <p id="recovery-info" className="text-sm text-muted">
        Email recovery requires this address and a working mail provider. The default Docker setup does not send mail.
        {passwordHint} Store your password and two-factor recovery codes separately.
      </p>
      <label className="grid gap-1">
        Password
        <input className={input} name="password" type="password" required minLength={12} maxLength={72} autoComplete="new-password" />
      </label>
      <label className="grid gap-1">
        Confirm password
        <input className={input} name="confirmPassword" type="password" required minLength={12} maxLength={72} autoComplete="new-password" />
      </label>
      <button type="submit" disabled={pending} className="min-h-11 rounded-md border border-line px-4 py-2 font-semibold hover:bg-surface-muted disabled:opacity-60">
        {pending ? 'Creating owner…' : 'Create owner account'}
      </button>
    </form>
  )
}
