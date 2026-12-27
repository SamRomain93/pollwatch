'use client'

import { useActionState } from 'react'
import { passwordHint } from '@/lib/auth/password-rules'

import { Alert, Button, ButtonLink, Field, INPUT_CLASS } from '@/components/ui'

import { activate, type ActivateState } from '../actions'

export function ActivateForm({ token, suggestion }: { token: string; suggestion: string }) {
  const [state, action, pending] = useActionState<ActivateState, FormData>(activate, {})
  const errors = state.errors ?? {}

  return (
    <form action={action} className="space-y-5" noValidate>
      <input type="hidden" name="token" value={token} />
      {errors._form && <Alert tone="error">{errors._form}</Alert>}
      {state.requestLink && <ButtonLink href="/sign-in/reset">Request a new link</ButtonLink>}

      <Field
        label="Choose a username"
        name="username"
        error={errors.username}
        hint="Letters, numbers, and . _ - only. This is what you will sign in with."
        required
      >
        <input
          id="username"
          name="username"
          autoComplete="username"
          autoCapitalize="none"
          defaultValue={state.username ?? suggestion}
          aria-invalid={errors.username ? true : undefined}
          className={INPUT_CLASS}
        />
      </Field>

      <Field
        label="Choose a password"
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

      <Field
        label="Confirm password"
        name="confirmPassword"
        error={errors.confirmPassword}
        required
      >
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
          {pending ? 'Creating your account…' : 'Create account and pick shifts'}
        </Button>
      </div>
    </form>
  )
}
