'use server'

import { and, eq, gte, isNull } from 'drizzle-orm'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { requireUser } from '@/lib/auth/dal'
import { checkRateLimit, noteSuccessfulRegistration, recordAttempt } from '@/lib/auth/rate-limit'
import { elections, users, volunteers } from '@/lib/db/schema'
import { recordFormRejection } from '@/lib/forms/rejections'
import { sendEmail, type SendResult } from '@/lib/notify/email'
import { getBrand } from '@/lib/brand'
import { EXAMPLE_CONTACT } from '@/lib/config'
import { confirmationOnTheWay } from '@/lib/notify/confirmation-copy'
import { alertConfirmationFailure, deliverConfirmation } from '@/lib/notify/confirmations'
import { getPolicy, validateRegistration, withPolicyRevision, type PolicyTransaction } from '@/lib/policy'
import { COLLECTION_CLOSED, POLICY_CHANGED, permitsCollection, permitsMinimalInterest } from '@/lib/policy/model'
import { nextElection } from '@/lib/queries/elections'
import { redactEmails } from '@/lib/redact'
import { easternDateKey } from '@/lib/time'
import { siteUrl } from '@/lib/url'

export type RegisterState = {
  status: 'idle' | 'error' | 'sent'
  errors?: Record<string, string>
  values?: Record<string, string>
  email?: string
  message?: string
}

const errorState = (message: string): RegisterState => ({ status: 'error', errors: { _form: message } })
const SAVE_FAILED = 'We could not save your registration. Please try again later.'

async function intake(formData: FormData, surface: 'register' | 'register.attach') {
  const policy = await getPolicy()
  const closed = () => ({ error: errorState(permitsMinimalInterest(policy) ? COLLECTION_CLOSED : 'Volunteer intake is not open.') } as const)
  if (!policy || !permitsCollection(policy)) return closed()
  const election = await nextElection()
  if (!election) return closed()
  if (formData.get('electionId') !== election.id) return { error: errorState('The election changed. Reload the registration form and try again.') } as const
  const validated = validateRegistration(policy, Object.fromEntries(formData))
  if (!validated.ok) {
    // Keep existing value-free diagnostics; stale or paused forms are not field failures.
    if (!validated.errors._form) await recordFormRejection(surface, new z.ZodError(
      Object.keys(validated.errors).map((key) => ({ code: 'custom', path: [key], message: 'Invalid field' })),
    ))
    return { error: { status: 'error', errors: validated.errors, values: validated.values } satisfies RegisterState } as const
  }
  return { policy, electionId: election.id, data: validated.data, values: validated.values }
}

async function electionStillOpen(tx: PolicyTransaction, id: string): Promise<boolean> {
  const [open] = await tx.select({ id: elections.id }).from(elections)
    .where(and(eq(elections.id, id), eq(elections.isActive, true), eq(elections.shiftSignupsOpen, true), gte(elections.electionDate, easternDateKey(new Date()))))
    .for('share')
  return !!open
}

export async function register(_prev: RegisterState, formData: FormData): Promise<RegisterState> {
  const submission = await intake(formData, 'register').catch(() => ({ error: errorState(SAVE_FAILED) } as const))
  if ('error' in submission) return submission.error
  const { policy, electionId, data, values } = submission

  let attemptId: Awaited<ReturnType<typeof recordAttempt>>
  let volunteerId: string
  let firstName: string
  try {
    const limit = await checkRateLimit('register', data.email)
    if (!limit.allowed) return { ...errorState(limit.message), values }
    attemptId = await recordAttempt('register', data.email, false)
    const saved = await withPolicyRevision(policy.revision, async (current, tx) => {
      if (!permitsCollection(current) || !(await electionStillOpen(tx, electionId))) return null
      // Repeated registration never overwrites an existing person's data,
      // even when the first requests race each other.
      const [created] = await tx.insert(volunteers).values(data)
        .onConflictDoNothing({ target: volunteers.email }).returning({ id: volunteers.id })
      if (created) return { id: created.id, firstName: data.firstName, hasAccount: false }
      const existing = await tx.query.volunteers.findFirst({
        where: eq(volunteers.email, data.email), columns: { id: true, firstName: true },
      })
      if (!existing) return null
      const account = await tx.query.users.findFirst({ where: eq(users.volunteerId, existing.id), columns: { id: true } })
      return { ...existing, hasAccount: !!account }
    })
    if (!saved) return errorState(POLICY_CHANGED)
    volunteerId = saved.id
    firstName = saved.firstName
    if (saved.hasAccount) {
      await sendAlreadyRegistered(data.email, firstName, policy.contactEmail)
      await noteSuccessfulRegistration(attemptId)
      return { status: 'sent', email: data.email }
    }
  } catch {
    return errorState(SAVE_FAILED)
  }

  let result: SendResult
  try {
    result = await deliverConfirmation({
      volunteerId,
      to: data.email,
      firstName,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    result = { ok: false, error: message }
  }

  if (!result.ok) {
    // The row is already saved. Say so, and let the retry job send the link.
    console.error('Confirmation email failed:', redactEmails(result.error))
    try {
      await alertConfirmationFailure({
        volunteerName: `${firstName} ${data.lastName}`,
        volunteerEmail: data.email,
        error: result.error,
      })
    } catch (error) {
      console.error(
        'Could not send the confirmation failure alert:',
        redactEmails(error instanceof Error ? error.message : error),
      )
    }
    await noteSuccessfulRegistration(attemptId)
    const brand = await getBrand().catch(() => null)
    const contact = brand && brand.email.toLowerCase() !== EXAMPLE_CONTACT
      ? brand
      : { name: policy.jurisdiction, email: policy.contactEmail }
    return { status: 'sent', email: data.email, message: confirmationOnTheWay(contact) }
  }

  await noteSuccessfulRegistration(attemptId)
  return { status: 'sent', email: data.email }
}

async function sendAlreadyRegistered(email: string, firstName: string, contactEmail: string) {
  const base = await siteUrl()
  const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  await sendEmail({
    to: email, toName: firstName, subject: 'You are already registered',
    html: `<p>Hi ${escape(firstName)},</p><p>An account already exists for this email address. <a href="${escape(base)}/sign-in">Sign in</a> or contact <a href="mailto:${escape(contactEmail)}">${escape(contactEmail)}</a> for help.</p>`,
    text: `Hi ${firstName},

Someone just submitted this email address to the volunteer registration form. You already have an account, so there is nothing more to do. Sign in at ${base}/sign-in.

If you need anything corrected, email ${contactEmail}. A new registration never overwrites your existing record.`,
  })
}

/** Attach only to the email already verified by the authenticated account. */
export async function attachVolunteerProfile(_prev: RegisterState, formData: FormData): Promise<RegisterState> {
  const user = await requireUser('/register')
  if (user.volunteerId) redirect('/my-shifts')
  const submission = await intake(formData, 'register.attach').catch(() => ({ error: errorState(SAVE_FAILED) } as const))
  if ('error' in submission) return submission.error
  const { policy, electionId, data } = submission
  if (data.email !== user.email?.trim().toLowerCase()) {
    return { status: 'error', errors: { email: 'Use the email address associated with this account.' } }
  }

  try {
    const result = await withPolicyRevision(policy.revision, async (current, tx) => {
      if (!permitsCollection(current) || !(await electionStillOpen(tx, electionId))) return null
      const [account] = await tx.select({ id: users.id, volunteerId: users.volunteerId, email: users.email }).from(users)
        .where(eq(users.id, user.userId)).for('update')
      if (!account || account.email?.trim().toLowerCase() !== data.email) return 'email'
      if (account.volunteerId) return 'success'

      const [created] = await tx.insert(volunteers).values({ ...data, emailConfirmedAt: new Date() })
        .onConflictDoNothing({ target: volunteers.email }).returning({ id: volunteers.id })
      let volunteerId = created?.id
      if (!volunteerId) {
        const [existing] = await tx.select({ id: volunteers.id }).from(volunteers)
          .where(eq(volunteers.email, data.email)).for('update')
        if (!existing || await tx.query.users.findFirst({ where: eq(users.volunteerId, existing.id), columns: { id: true } })) return 'email'
        volunteerId = existing.id
        // Linking an existing profile is not permission to overwrite its data or consent.
        await tx.update(volunteers).set({ emailConfirmedAt: new Date() }).where(eq(volunteers.id, volunteerId))
      }
      await tx.update(users).set({ volunteerId }).where(and(eq(users.id, account.id), isNull(users.volunteerId)))
      return 'success'
    })
    if (result === 'email') return { status: 'error', errors: { email: 'This account could not be matched to that email.' } }
    if (!result) return errorState(POLICY_CHANGED)
  } catch {
    return errorState(SAVE_FAILED)
  }
  redirect('/polling-locations?welcome=1')
}
