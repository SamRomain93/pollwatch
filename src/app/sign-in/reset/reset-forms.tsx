'use client'

import Link from 'next/link'
import { useActionState } from 'react'
import { passwordHint } from '@/lib/auth/password-rules'

import { Alert, Button, Field, INPUT_CLASS } from '@/components/ui'
import type { PublicBrand } from '@/lib/brand/profile'
import { telHref } from '@/lib/tel'

import {
  completeReset,
  requestReset,
  type ResetCompleteState,
  type ResetRequestState,
} from './actions'

export function RequestResetForm({ email, phone }: Pick<PublicBrand, 'email' | 'phone'>) {
  const [state, action, pending] = useActionState<ResetRequestState, FormData>(requestReset, {
    status: 'idle',
  })

  if (state.status === 'sent') {
    return (
      <Alert tone="success" title="Check your email">
        <p>
          If <strong>{state.email}</strong> matches an eligible account and mail is configured,
          look for a reset or activation link. Reset links expire after two hours.
        </p>
        <p className="mt-3 break-words">
          Nothing after a few minutes? Check your spam folder, or email{' '}
          <a href={`mailto:${email}`} className="underline underline-offset-4">
            {email}
          </a>{phone && (<>{' '}or call{' '}
          <a href={telHref(phone)} className="underline underline-offset-4">
            {phone}
          </a></>)}
          .
        </p>
      </Alert>
    )
  }

  const errors = state.errors ?? {}

  return (
    <form action={action} className="space-y-5" noValidate>
      {errors._form && <Alert tone="error">{errors._form}</Alert>}

      <Field
        label="Your email address"
        name="email"
        error={errors.email}
        hint="The address you used when you registered. We will send your username too."
        required
      >
        <input
          id="email"
          name="email"
          type="email"
          inputMode="email"
          autoComplete="email"
          aria-invalid={errors.email ? true : undefined}
          className={INPUT_CLASS}
        />
      </Field>

      <label className="flex items-start gap-2">
        <input type="checkbox" name="admin" className="mt-1" />
        Reset my separate administrator account if this email is also registered as a volunteer.
      </label>

      <div className="form-actions">
        <Button type="submit" disabled={pending} className="w-full sm:w-auto">
          {pending ? 'Sending…' : 'Email me a reset link'}
        </Button>
      </div>
    </form>
  )
}

export function CompleteResetForm({ token }: { token: string }) {
  const [state, action, pending] = useActionState<ResetCompleteState, FormData>(completeReset, {})
  const errors = state.errors ?? {}

  return (
    <form action={action} className="space-y-5" noValidate>
      <input type="hidden" name="token" value={token} />
      {errors._form && (
        <Alert tone="error">
          {errors._form}{' '}
          <Link href="/sign-in/reset" className="font-medium underline underline-offset-4">
            Request a new link
          </Link>
          .
        </Alert>
      )}

      <Field
        label="New password"
        name="password"
        error={errors.password}
        hint={passwordHint}
        required
      >
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="new-password"
          aria-invalid={errors.password ? true : undefined}
          className={INPUT_CLASS}
        />
      </Field>

      <Field label="Confirm new password" name="confirmPassword" error={errors.confirmPassword} required>
        <input
          id="confirmPassword"
          name="confirmPassword"
          type="password"
          autoComplete="new-password"
          aria-invalid={errors.confirmPassword ? true : undefined}
          className={INPUT_CLASS}
        />
      </Field>

      <div className="form-actions">
        <Button type="submit" disabled={pending} className="w-full sm:w-auto">
          {pending ? 'Saving…' : 'Save password and sign in'}
        </Button>
      </div>
    </form>
  )
}
