'use server'

import { redirect } from 'next/navigation'

import { cancelAdminMfa, finishAdminMfa } from '@/lib/auth/session'

export type MfaFormState = { error?: string; recoveryCodes?: string[]; next?: string }

export async function verifyAdminCode(_prev: MfaFormState, formData: FormData): Promise<MfaFormState> {
  const kind = formData.get('kind')
  const code = formData.get('code')
  if ((kind !== 'totp' && kind !== 'recovery') || typeof code !== 'string' || !code.trim()) {
    return { error: 'Enter your authenticator or recovery code.' }
  }
  const result = await finishAdminMfa(kind, code.length <= 64 ? code : '')
  if (result.status === 'signed-in') {
    if (result.recoveryCodes) return { recoveryCodes: result.recoveryCodes, next: result.next }
    redirect(result.next)
  }
  if (result.status === 'replacement') redirect('/sign-in/mfa')
  if (result.status === 'limited') {
    return { error: 'Too many tries. Wait 15 minutes, then start again with your password.' }
  }
  if (result.status === 'expired') {
    return { error: 'This verification expired or was replaced. Start again with your password.' }
  }
  if (result.status === 'unavailable') {
    return { error: 'Two-factor verification is unavailable. Ask your site operator to check its configuration before trying again.' }
  }
  return { error: kind === 'recovery' ? 'That recovery code is incorrect or has already been used.' :
    'That code did not work. Wait for a new authenticator code and check your device clock.' }
}

export async function restartAdminSignIn(): Promise<void> {
  await cancelAdminMfa()
  redirect('/sign-in')
}
