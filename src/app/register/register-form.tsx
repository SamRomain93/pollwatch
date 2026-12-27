'use client'

import Link from 'next/link'
import { useActionState, useState } from 'react'
import { Alert, Button } from '@/components/ui'
import type { IntakeFormConfig } from '@/lib/policy/model'
import type { RegisterState } from './actions'
import { IntakeAttestations, IntakeFields } from './intake-fields'

const INITIAL: RegisterState = { status: 'idle' }

export function RegisterForm({ action: serverAction, config, electionId, term, defaultEmail }: {
  action: (state: RegisterState, formData: FormData) => Promise<RegisterState>
  config: IntakeFormConfig
  electionId: string
  term: string
  defaultEmail?: string
}) {
  const [state, action, pending] = useActionState(serverAction, INITIAL)
  const [smsChecked, setSmsChecked] = useState(false)
  if (state.status === 'sent') return (
    <Alert tone="success" title={state.message ? undefined : 'Check your email'}>
      {state.message ? <p>{state.message}</p> : <>
        <p>Check <strong>{state.email}</strong> for instructions to confirm your registration or sign in.</p>
        <p className="mt-3">Nothing after a few minutes? Check your spam folder or <a href={`mailto:${config.contactEmail}`} className="underline">contact the organizers</a>.</p>
      </>}
    </Alert>
  )

  const errors = state.errors ?? {}
  const values = { email: defaultEmail ?? '', ...state.values }
  return (
    <form action={action} className="space-y-6">
      {state.status === 'error' && <Alert tone="error">{errors._form ?? 'Check the answers marked below and try again.'}</Alert>}
      <fieldset className="space-y-5" disabled={pending}>
        <legend className="sr-only">{term} details</legend>
        <input type="hidden" name="electionId" value={electionId} />
        <IntakeFields config={config} values={values} errors={errors} emailLocked={!!defaultEmail} onPhoneChange={() => setSmsChecked(false)} />
        <IntakeAttestations config={config} values={values} errors={errors} smsChecked={smsChecked} onSmsChange={setSmsChecked} />
        <Button type="submit" disabled={pending} className="w-full sm:w-auto">{pending ? 'Submitting…' : defaultEmail ? `Save ${term} details` : 'Submit registration'}</Button>
      </fieldset>
      {!defaultEmail && <p className="text-sm text-muted">Already registered? <Link href="/sign-in" className="text-accent underline">Sign in</Link></p>}
    </form>
  )
}
