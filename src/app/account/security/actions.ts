'use server'

import { redirect } from 'next/navigation'

import { changeAdminSecurity } from '@/lib/auth/session'

export type SecurityState = { error?: string }

export async function updateAdminSecurity(_prev: SecurityState, formData: FormData): Promise<SecurityState> {
  const intent = formData.get('intent')
  const password = formData.get('password')
  const code = formData.get('code')
  if ((intent !== 'replace' && intent !== 'revoke') || typeof password !== 'string' ||
    !password || typeof code !== 'string' || !code.trim()) {
    return { error: 'Enter your password and a current authenticator code.' }
  }
  const result = await changeAdminSecurity(intent, password, code)
  if (result === 'replacement') redirect('/sign-in/mfa')
  if (result === 'revoked') redirect('/sign-in?signedOut=1')
  if (result === 'expired') redirect('/sign-in?next=%2Faccount%2Fsecurity')
  if (result === 'limited') return { error: 'Too many tries. Wait 15 minutes and try again.' }
  if (result === 'unavailable') return { error: 'Two-factor verification is unavailable. Ask your site operator to check its configuration.' }
  return { error: 'The password or code did not match. If you just used an authenticator code, wait for a new one.' }
}
