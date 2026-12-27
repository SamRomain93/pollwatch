'use client'

import { useActionState } from 'react'
import Link from 'next/link'
import { Alert, Button, Field, INPUT_CLASS } from '@/components/ui'
import { joinInterestList, type InterestState } from './actions'

const INITIAL: InterestState = { status: 'idle' }

export function InterestForm({ revision, contactEmail, consentText }: { revision: string; contactEmail: string; consentText: string }) {
  const [state, action, pending] = useActionState(joinInterestList, INITIAL)
  if (state.status === 'saved') return (
    <Alert tone="success" title="Your interest has been saved">
      <p>If this email was already on the list, its original details have been kept. This does not create an account or assign a shift. No confirmation email is needed.</p>
      <p className="mt-3">Organizers may email you when future opportunities are available. No dates or shifts are promised.</p>
      <p className="mt-3">To correct your details or leave the list, email <a className="text-accent underline" href={`mailto:${contactEmail}`}>{contactEmail}</a>. Already have an account? <Link className="text-accent underline" href="/sign-in">Sign in</Link>.</p>
    </Alert>
  )
  return (
    <form action={action} className="space-y-6">
      <input type="hidden" name="policyRevision" value={revision} />
      {state.errors?._form && <Alert tone="error">{state.errors._form}</Alert>}
      <div className="grid gap-6 sm:grid-cols-2">
        <Field name="firstName" label="First name" required error={state.errors?.firstName}>
          <input id="firstName" name="firstName" autoComplete="given-name" required maxLength={100} className={INPUT_CLASS} />
        </Field>
        <Field name="lastName" label="Last name" required error={state.errors?.lastName}>
          <input id="lastName" name="lastName" autoComplete="family-name" required maxLength={100} className={INPUT_CLASS} />
        </Field>
      </div>
      <Field name="email" label="Email address" required error={state.errors?.email}>
        <input id="email" name="email" type="email" autoComplete="email" required maxLength={254} className={INPUT_CLASS} />
      </Field>
      <div hidden aria-hidden="true">
        <label htmlFor="website">Leave this empty</label>
        <input id="website" name="website" tabIndex={-1} autoComplete="off" />
      </div>
      <div className="rounded-lg border border-line p-4">
        <label className="flex min-h-11 items-start gap-3 text-base leading-relaxed" htmlFor="consent">
          <input id="consent" name="consent" type="checkbox" required className="mt-1.5 h-5 w-5 shrink-0 accent-accent" aria-describedby={state.errors?.consent ? 'consent-error' : undefined} aria-invalid={Boolean(state.errors?.consent)} />
          <span>{consentText}</span>
        </label>
        {state.errors?.consent && <p id="consent-error" role="alert" className="mt-2 text-danger">{state.errors.consent}</p>}
      </div>
      <p className="text-sm leading-relaxed text-muted">We save your name, email, this consent and the submission time in organizer records. No email or text is sent when you submit. This is not a general newsletter or SMS signup. To correct or remove your details, <Link className="text-accent underline" href={`mailto:${contactEmail}`}>contact the organizers</Link>.</p>
      <p className="text-sm leading-relaxed text-muted">To prevent abuse, we also record your email and a hash of your IP address, even if signup fails. After one hour, the next submission or scheduled cleanup removes that attempt record.</p>
      <Button type="submit" disabled={pending} className="w-full sm:w-auto">{pending ? 'Saving your interest…' : 'Join the interest list'}</Button>
    </form>
  )
}