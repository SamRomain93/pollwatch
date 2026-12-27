'use server'

import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { beginPasswordSignIn, getSessionUser } from '@/lib/auth/session'
import { isSetupOrigin, readOwnerInput, validateSetupToken } from '@/lib/installation/owner'
import { bootstrapOwner } from '@/lib/installation/runtime'

export type InstallFormState = { error?: string }

export async function createOwner(
  _state: InstallFormState,
  form: FormData,
): Promise<InstallFormState> {
  const request = await headers()
  const origin = request.get('origin')
  const trustedHost = request.get('x-forwarded-host') ?? request.get('host')
  if (
    !isSetupOrigin(origin, process.env.SITE_URL) ||
    !origin ||
    new URL(origin).host !== trustedHost ||
    !validateSetupToken(form.get('setupToken'))
  ) {
    return {
      error:
        'Setup was not authorized. Use the configured site address and check your setup token.',
    }
  }

  try {
    if (await getSessionUser()) return { error: 'Setup is unavailable for signed-in accounts.' }
  } catch {
    return { error: 'Setup is currently unavailable. Contact the installation operator.' }
  }
  const input = readOwnerInput(form)
  if (!input)
    return {
      error:
        'Check the public name (no commas), county, two-letter state, public email, owner username and matching passwords (at least 12 characters with a letter and number, 72 UTF-8 bytes maximum).',
    }
  const result = await bootstrapOwner(input)
  if (result.kind !== 'created')
    return { error: 'Setup is no longer available. Sign in or contact the installation operator.' }

  // The claim committed. Do not reopen it if sign-in fails, or bypass required MFA.
  const login = await beginPasswordSignIn(result.userId, result.passwordHash, '/admin/setup').catch(
    () => 'unavailable',
  )
  if (login === 'challenge') redirect('/sign-in/mfa')
  if (login !== 'signed-in') redirect('/sign-in?next=%2Fadmin%2Fsetup')
  redirect('/admin/setup')
}
