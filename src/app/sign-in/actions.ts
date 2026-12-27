'use server'

import { and, eq, gt, isNull } from 'drizzle-orm'
import { redirect } from 'next/navigation'

import { isAdminRole } from '@/lib/auth/capabilities'
import { fakeVerify, hashPassword, hashToken, verifyPassword } from '@/lib/auth/password'
import { checkRateLimit, recordAttempt } from '@/lib/auth/rate-limit'
import { beginPasswordSignIn, createSession, destroySession } from '@/lib/auth/session'
import { db } from '@/lib/db'
import { authTokens, users, volunteers } from '@/lib/db/schema'
import { safeRedirect } from '@/lib/safe-redirect'
import { activationSchema, fieldErrors, signInSchema } from '@/lib/validation'

export type SignInState = { errors?: Record<string, string>; username?: string; resumeMfa?: boolean }

export async function signIn(_prev: SignInState, formData: FormData): Promise<SignInState> {
  const parsed = signInSchema.safeParse(Object.fromEntries(formData))
  if (!parsed.success) {
    return {
      errors: fieldErrors(parsed.error),
      username: String(formData.get('username') ?? ''),
    }
  }

  const { username, password } = parsed.data

  const limit = await checkRateLimit('sign_in', username)
  if (!limit.allowed) {
    return { errors: { _form: limit.message }, username }
  }

  const user = await db.query.users.findFirst({
    where: eq(users.username, username),
    columns: { id: true, passwordHash: true, isActive: true, role: true },
  })

  if (!user) {
    await fakeVerify() // keep the timing indistinguishable from a wrong password
    await recordAttempt('sign_in', username, false)
    return { errors: { _form: 'Incorrect username or password.' }, username }
  }

  const valid = await verifyPassword(password, user.passwordHash)
  if (!valid || !user.isActive) {
    await recordAttempt('sign_in', username, false)
    return { errors: { _form: 'Incorrect username or password.' }, username }
  }

  const next = safeRedirect(formData.get('next'), isAdminRole(user.role) ? '/admin' : '/polling-locations')
  const result = await beginPasswordSignIn(user.id, user.passwordHash, next)
  if (result === 'invalid') return { errors: { _form: 'Incorrect username or password.' }, username }
  if (result === 'replacement-pending') return {
    errors: { _form: 'Authenticator replacement is already in progress. Continue in the original browser, or wait ten minutes before starting again.' },
    username, resumeMfa: true,
  }
  if (result === 'unavailable') return {
    errors: { _form: 'Sign-in is temporarily unavailable. If this persists, ask your site operator to check administrator two-factor configuration and database migrations.' },
    username,
  }
  await recordAttempt('sign_in', username, true)
  redirect(result === 'challenge' ? '/sign-in/mfa' : next)
}

export type ActivateState = { errors?: Record<string, string>; username?: string; requestLink?: boolean }

export async function activate(_prev: ActivateState, formData: FormData): Promise<ActivateState> {
  const parsed = activationSchema.safeParse(Object.fromEntries(formData))
  if (!parsed.success) {
    return {
      errors: fieldErrors(parsed.error),
      username: String(formData.get('username') ?? ''),
    }
  }

  const { token, username, password } = parsed.data

  const limit = await checkRateLimit('activate', username)
  if (!limit.allowed) {
    return { errors: { _form: limit.message }, username }
  }

  const record = await db.query.authTokens.findFirst({
    where: and(
      eq(authTokens.tokenHash, hashToken(token)),
      eq(authTokens.purpose, 'confirm_email'),
      isNull(authTokens.usedAt),
      gt(authTokens.expiresAt, new Date()),
    ),
    columns: { id: true, volunteerId: true },
  })

  // `volunteerId` is nullable since admin invite tokens are user-scoped. An
  // activation token without one would be a data error, so treat it as invalid
  // rather than assuming.
  if (!record?.volunteerId) {
    await recordAttempt('activate', username, false)
    return {
      errors: { _form: 'This confirmation link is no longer valid. Request a new link with the email address you registered with.' },
      requestLink: true,
      username,
    }
  }

  const taken = await db.query.users.findFirst({
    where: eq(users.username, username),
    columns: { id: true },
  })
  if (taken) {
    return { errors: { username: 'That username is taken. Try another.' }, username }
  }

  const volunteerId = record.volunteerId
  const existingAccount = await db.query.users.findFirst({
    where: eq(users.volunteerId, volunteerId),
    columns: { id: true },
  })
  if (existingAccount) {
    return {
      errors: { _form: 'This registration already has an account. Sign in below instead.' },
      username,
    }
  }

  const passwordHash = await hashPassword(password)

  const userId = await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(users)
      .values({ volunteerId, username, passwordHash, role: 'volunteer' })
      .returning({ id: users.id })

    await tx
      .update(volunteers)
      .set({ emailConfirmedAt: new Date(), updatedAt: new Date() })
      .where(eq(volunteers.id, volunteerId))

    await tx.update(authTokens).set({ usedAt: new Date() }).where(eq(authTokens.id, record.id))

    return created.id
  })

  await recordAttempt('activate', username, true)
  if (!await createSession(userId, passwordHash)) redirect('/sign-in')
  redirect('/polling-locations?welcome=1')
}

export async function signOut(): Promise<void> {
  await destroySession()
  redirect('/')
}
