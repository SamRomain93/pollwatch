'use client'

import { useActionState } from 'react'

import { Alert, Button, ButtonLink, Card, Field, INPUT_CLASS } from '@/components/ui'
import type { PendingMfa } from '@/lib/auth/session'

import { restartAdminSignIn, verifyAdminCode, type MfaFormState } from './actions'

export function MfaForm({ pending }: { pending: PendingMfa }) {
  const [state, action, submitting] = useActionState<MfaFormState, FormData>(verifyAdminCode, {}, '/sign-in/mfa')
  if (state.recoveryCodes) return (
    <Card>
      <h2 className="text-xl font-semibold">Save your recovery codes now</h2>
      <p className="mt-2">Store these somewhere separate from your authenticator, such as a password manager or a paper copy. They will not be shown again. Each can be used once to replace a lost authenticator.</p>
      <ul aria-label="Recovery codes" className="my-5 space-y-1 font-mono text-sm">
        {state.recoveryCodes.map((code) => <li key={code} className="break-all">{code}</li>)}
      </ul>
      <ButtonLink href={state.next ?? '/admin'}>I saved my codes — continue</ButtonLink>
    </Card>
  )
  if (pending.status !== 'ready') return (
    <Card>
      <Alert tone="warning" title={pending.status === 'expired' ? 'Verification expired' : 'Two-factor is unavailable'}>
        {state.error ?? (pending.status === 'expired' ? 'Start again with your username and password.' :
          'Ask your site operator to check two-factor configuration and database migrations.')}
      </Alert>
      <form action={restartAdminSignIn} className="mt-4"><Button type="submit">Back to sign in</Button></form>
    </Card>
  )

  const setup = pending.purpose !== 'verify'
  return (
    <Card>
      <div className="space-y-4">
        {setup ? <>
          <h2 className="text-xl font-semibold">{pending.purpose === 'replace' ? 'Set up your replacement authenticator' : 'Set up an authenticator'}</h2>
          <p>In your authenticator app, add an account using a setup key. Choose time-based (TOTP), then enter the key below. If your app asks, use SHA-1, six digits, and a 30-second interval.</p>
          <p className="break-all rounded border p-3 font-mono" aria-label="Authenticator setup key">{pending.setupKey}</p>
          {pending.purpose === 'replace' && <p>Your old authenticator and remaining recovery codes will stop working once you confirm the new authenticator. Save the new recovery codes before leaving.</p>}
        </> : <p>Enter the current six-digit code from your authenticator app.</p>}
        <p className="text-sm text-muted">This verification expires after ten minutes. Do not share your codes or setup key.</p>
        {state.error && <Alert tone="error">{state.error}</Alert>}
        <form action={action} className="space-y-4">
          <input type="hidden" name="kind" value="totp" />
          <Field label="Authenticator code" name="authenticator-code" required>
            <input id="authenticator-code" name="code" className={INPUT_CLASS} inputMode="numeric"
              autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required />
          </Field>
          <Button type="submit" disabled={submitting}>{submitting ? 'Verifying…' : setup ? 'Confirm authenticator' : 'Verify and sign in'}</Button>
        </form>
        {!setup && <details className="space-y-3 pt-2">
          <summary className="cursor-pointer font-medium text-accent">Lost your authenticator? Use a recovery code</summary>
          <p className="text-sm text-muted">You will need to set up a replacement authenticator before you can access your account. Your recovery code is consumed as soon as it is accepted; complete the replacement in this browser.</p>
          <form action={action} className="space-y-3">
            <input type="hidden" name="kind" value="recovery" />
            <Field label="Recovery code" name="recovery-code" required>
              <input id="recovery-code" name="code" className={INPUT_CLASS} type="password"
                autoComplete="off" spellCheck={false} maxLength={64} required />
            </Field>
            <Button type="submit" variant="secondary" disabled={submitting}>Use recovery code</Button>
          </form>
        </details>}
        <form action={restartAdminSignIn}>
          <Button type="submit" variant="secondary" disabled={submitting}>Start over</Button>
        </form>
      </div>
    </Card>
  )
}
