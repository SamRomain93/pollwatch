'use server'

import { and, eq, isNull, ne } from 'drizzle-orm'
import { redirect } from 'next/navigation'

import { generateToken, hashPassword, hashToken } from '@/lib/auth/password'
import { checkRateLimit, recordAttempt } from '@/lib/auth/rate-limit'
import { createSession, destroySession } from '@/lib/auth/session'
import { findSetPasswordToken, redeemSetPasswordToken } from '@/lib/auth/set-password-token'
import { db } from '@/lib/db'
import { authTokens, users, volunteers } from '@/lib/db/schema'
import { preflightEmail, sendEmail } from '@/lib/notify/email'
import { passwordResetEmail, resendActivationEmail } from '@/lib/notify/templates'
import { siteUrl } from '@/lib/url'
import { fieldErrors, resetCompleteSchema, resetRequestSchema } from '@/lib/validation'

/** Short, because a password reset link sitting in an inbox is a standing key. */
const RESET_TTL_MS = 2 * 60 * 60 * 1000

export type ResetRequestState = { status: 'idle' | 'error' | 'sent'; errors?: Record<string, string>; email?: string }

/**
 * Send a reset link.
 *
 * Always reports the same thing regardless of whether the address is
 * registered, so this cannot be used to find out who has signed up. The
 * difference is in which email gets sent — or whether one is sent at all.
 */
export async function requestReset(
  _prev: ResetRequestState,
  formData: FormData,
): Promise<ResetRequestState> {
  const parsed = resetRequestSchema.safeParse(Object.fromEntries(formData))
  if (!parsed.success) {
    return { status: 'error', errors: fieldErrors(parsed.error) }
  }

  const { email } = parsed.data

  const limit = await checkRateLimit('password_reset', email)
  if (!limit.allowed) {
    return { status: 'error', errors: { _form: limit.message } }
  }
  await recordAttempt('password_reset', email, false)
  if (await preflightEmail(email)) return { status: 'sent', email }

  // A separate staff account can share a mailbox with a volunteer record.
  const volunteer = parsed.data.admin ? undefined : await db.query.volunteers.findFirst({
    where: eq(volunteers.email, email),
    columns: { id: true, firstName: true, emailSuppressedAt: true },
  })

  // Admin accounts have no volunteer record, so they are found by their own
  // address. This is what lets an invited admin who lost their invite email
  // recover on their own: "forgot password" issues a normal two-hour reset
  // against the account, which works even though its stored hash is unusable.
  const adminAccount = volunteer
    ? undefined
    : await db.query.users.findFirst({
        where: and(eq(users.email, email), isNull(users.volunteerId), ne(users.role, 'volunteer'), eq(users.isActive, true)),
        columns: { id: true, username: true },
      })

  if (adminAccount) {
    await db
      .delete(authTokens)
      .where(and(eq(authTokens.userId, adminAccount.id), eq(authTokens.purpose, 'password_reset')))

    const token = generateToken()
    await db.insert(authTokens).values({
      userId: adminAccount.id,
      tokenHash: hashToken(token),
      purpose: 'password_reset',
      expiresAt: new Date(Date.now() + RESET_TTL_MS),
    })
    const base = await siteUrl()
    await sendEmail(
      passwordResetEmail({
        to: email,
        firstName: adminAccount.username,
        username: adminAccount.username,
        resetUrl: `${base}/sign-in/reset/confirm?token=${token}`,
      }),
    )
  }

  if (volunteer) {
    const account = await db.query.users.findFirst({
      where: eq(users.volunteerId, volunteer.id),
      columns: { id: true, username: true },
    })

    // Replace any outstanding reset link so only the newest one works.
    await db
      .delete(authTokens)
      .where(and(eq(authTokens.volunteerId, volunteer.id), eq(authTokens.purpose, 'password_reset')))

    const token = generateToken()
    const base = await siteUrl()

    if (account) {
      await db.insert(authTokens).values({
        volunteerId: volunteer.id,
        tokenHash: hashToken(token),
        purpose: 'password_reset',
        expiresAt: new Date(Date.now() + RESET_TTL_MS),
      })
      await sendEmail(
        passwordResetEmail({
          to: email,
          firstName: volunteer.firstName,
          username: account.username,
          resetUrl: `${base}/sign-in/reset/confirm?token=${token}`,
        }),
      )
    } else {
      // Registered but never finished setting up. A reset link would be
      // meaningless — they need the activation link again.
      await db
        .delete(authTokens)
        .where(and(eq(authTokens.volunteerId, volunteer.id), eq(authTokens.purpose, 'confirm_email')))
      await db.insert(authTokens).values({
        volunteerId: volunteer.id,
        tokenHash: hashToken(token),
        purpose: 'confirm_email',
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      })
      await sendEmail(
        resendActivationEmail({
          to: email,
          firstName: volunteer.firstName,
          activationUrl: `${base}/sign-in/activate?token=${token}`,
        }),
      )
    }
  }

  return { status: 'sent', email }
}

export type ResetCompleteState = { errors?: Record<string, string> }

export async function completeReset(
  _prev: ResetCompleteState,
  formData: FormData,
): Promise<ResetCompleteState> {
  const parsed = resetCompleteSchema.safeParse(Object.fromEntries(formData))
  if (!parsed.success) {
    return { errors: fieldErrors(parsed.error) }
  }

  const { token, password } = parsed.data

  const limit = await checkRateLimit('password_reset', null)
  if (!limit.allowed) return { errors: { _form: limit.message } }

  const record = await findSetPasswordToken(token)
  if (!record) {
    await recordAttempt('password_reset', null, false)
    return {
      errors: {
        _form:
          'That link is invalid or has expired. Reset links last two hours and invite links last seven days — request a new one below, or ask for a fresh invite.',
      },
    }
  }

  const passwordHash = await hashPassword(password)
  const account = await redeemSetPasswordToken(record, passwordHash)
  if (!account) {
    await recordAttempt('password_reset', null, false)
    return { errors: { _form: 'That link is invalid or has expired. Request a new link or ask for a fresh invite.' } }
  }
  await recordAttempt('password_reset', null, true)
  if (account.role === 'volunteer' && await createSession(account.id, passwordHash)) {
    redirect('/my-shifts?reset=1')
  }
  // An invite or email reset is not a second factor. Established factors and
  // recovery codes are unchanged; new administrators enroll after password sign-in.
  await destroySession()
  redirect('/sign-in?passwordSet=1')
}
