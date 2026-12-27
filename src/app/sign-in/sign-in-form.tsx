'use client'

import Link from 'next/link'
import { useActionState } from 'react'

import { Alert, Button, Field, INPUT_CLASS } from '@/components/ui'

import { signIn, type SignInState } from './actions'

export function SignInForm({ next }: { next?: string }) {
  const [state, action, pending] = useActionState<SignInState, FormData>(signIn, {})
  const errors = state.errors ?? {}

  return (
    <form action={action} className="space-y-5" noValidate>
      {next && <input type="hidden" name="next" value={next} />}
      {errors._form && <Alert tone="error">{errors._form}</Alert>}
      {state.resumeMfa && <Link href="/sign-in/mfa" prefetch={false} className="text-accent underline underline-offset-4">Continue authenticator replacement</Link>}

      <Field label="Username" name="username" error={errors.username} required>
        <input
          id="username"
          name="username"
          autoComplete="username"
          autoCapitalize="none"
          defaultValue={state.username}
          aria-invalid={errors.username ? true : undefined}
          className={INPUT_CLASS}
        />
      </Field>

      <Field label="Password" name="password" error={errors.password} required>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          aria-invalid={errors.password ? true : undefined}
          className={INPUT_CLASS}
        />
      </Field>

      <div className="form-actions">
        <Button type="submit" disabled={pending} className="w-full sm:w-auto">
          {pending ? 'Signing in…' : 'Sign in'}
        </Button>
      </div>
    </form>
  )
}
