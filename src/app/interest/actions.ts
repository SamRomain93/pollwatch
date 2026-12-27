"use server"

import { reserveInterestAttempt } from '@/lib/auth/rate-limit'
import { getBrand } from '@/lib/brand'
import { pollWatcherInterests } from '@/lib/db/schema'
import { INTEREST_CONSENT, interestNotice, interestSchema } from '@/lib/interest'
import { getPolicy, withPolicyRevision } from '@/lib/policy'
import { INTEREST_CLOSED, POLICY_CHANGED, permitsMinimalInterest } from '@/lib/policy/model'
import { fieldErrors } from '@/lib/validation'

export type InterestState = {
  status: 'idle' | 'error' | 'saved'
  errors?: Record<string, string>
}
const formError = (message: string): InterestState => ({ status: 'error', errors: { _form: message } })

/** Save only. No mail, tokens, account, volunteer record or assignment. */
export async function joinInterestList(_prev: InterestState, formData: FormData): Promise<InterestState> {
  const policy = await getPolicy()
  if (!policy || !permitsMinimalInterest(policy)) return formError(INTEREST_CLOSED)
  const revisions = formData.getAll('policyRevision')
  const [postedRevision] = revisions
  if (revisions.length !== 1 || typeof postedRevision !== 'string') return formError(POLICY_CHANGED)
  if (postedRevision !== policy.revision && !postedRevision.startsWith(`${policy.revision}.`)) return formError(POLICY_CHANGED)
  const parsed = interestSchema.safeParse(Object.fromEntries(formData))
  if (!parsed.success) return { status: 'error', errors: fieldErrors(parsed.error) }
  const { firstName, lastName, email } = parsed.data
  try {
    const notice = interestNotice(policy.revision, await getBrand())
    // Legacy clients/fixtures may send just the policy revision for the named
    // default notice. They must not agree to an owner-customized notice sight unseen.
    const matchesDefault = postedRevision === policy.revision && notice.text === INTEREST_CONSENT
    if (postedRevision !== notice.revision && !matchesDefault) return formError(POLICY_CHANGED)
    const limit = await reserveInterestAttempt(email)
    if (!limit.allowed) return formError(limit.message)
    const accepted = await withPolicyRevision(policy.revision, async (current, tx) => {
      if (!permitsMinimalInterest(current)) return false
      await tx.insert(pollWatcherInterests)
        .values({ firstName, lastName, email, consentText: notice.text })
        .onConflictDoNothing({ target: pollWatcherInterests.email })
        .returning({ id: pollWatcherInterests.id })
      return true
    })
    // Duplicate submissions do not overwrite the original or reveal membership.
    return accepted ? { status: 'saved' } : formError(POLICY_CHANGED)
  } catch {
    // Database errors can embed the supplied PII and SQL. Do not log them.
    console.error('[interest] Could not save interest submission')
    return formError('We could not save your interest. Please try again, or contact us for help.')
  }
}
