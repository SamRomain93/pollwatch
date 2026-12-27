'use client'

import { useActionState } from 'react'

import { Alert, Button, Field, INPUT_CLASS } from '@/components/ui'

import { updateAdminSecurity, type SecurityState } from './actions'

export function SecurityForm() {
  const [state, action, pending] = useActionState<SecurityState, FormData>(updateAdminSecurity, {})
  return (
    <form action={action} className="space-y-4">
      {state.error && <Alert tone="error">{state.error}</Alert>}
      <Field label="Current password" name="password" required>
        <input id="password" name="password" type="password" autoComplete="current-password" required className={INPUT_CLASS} />
      </Field>
      <Field label="Current authenticator code" name="code" required>
        <input id="code" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required className={INPUT_CLASS} />
      </Field>
      <p className="text-sm text-muted">If you just signed in, wait for your app to show a new code. After replacing your authenticator, you will receive a new set of recovery codes.</p>
      <div className="flex flex-wrap gap-3">
        <Button type="submit" name="intent" value="replace" disabled={pending}>Replace authenticator</Button>
        <Button type="submit" name="intent" value="revoke" variant="secondary" disabled={pending}>Sign out on all devices</Button>
      </div>
    </form>
  )
}
