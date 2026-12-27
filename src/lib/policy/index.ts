import 'server-only'

import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { siteContent } from '@/lib/db/schema'
import { permitsCollection, policySchema, type Policy, type PolicyDraft } from './model'

export { validateContactEdit, validateRegistration } from './intake'
export type { ContactData, RegistrationData } from './intake'
export const POLICY_KEY = 'intake.policy.v1'
export type PolicyTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0]

function decode(value?: string): Policy | null {
  if (!value) return null
  try {
    const result = policySchema.safeParse(JSON.parse(value))
    return result.success ? result.data : null
  } catch {
    return null
  }
}

export async function getPolicy(): Promise<Policy | null> {
  try {
    const [row] = await db.select({ value: siteContent.value }).from(siteContent).where(eq(siteContent.key, POLICY_KEY))
    return decode(row?.value)
  } catch {
    return null // An inaccessible policy is never permission to collect.
  }
}

/** Collection capability; the public registration action also requires an open election. */
export async function canCollect(): Promise<boolean> {
  return permitsCollection(await getPolicy())
}

export async function lockedPolicy(tx: PolicyTransaction) {
  const [row] = await tx.select({ value: siteContent.value }).from(siteContent)
    .where(eq(siteContent.key, POLICY_KEY)).for('share')
  return decode(row?.value)
}

/** Recheck the exact notice version and hold it until the local write commits. */
export async function withPolicyRevision<T>(
  revision: string, work: (policy: Policy, tx: PolicyTransaction) => Promise<T>,
): Promise<T | null> {
  return db.transaction(async (tx) => {
    const policy = await lockedPolicy(tx)
    return policy?.revision === revision ? work(policy, tx) : null
  })
}

export async function savePolicy(draft: PolicyDraft, expectedRevision: string | null, userId: string): Promise<boolean> {
  const policy = policySchema.parse({ ...draft, revision: randomUUID() })
  try {
    return await db.transaction(async (tx) => {
      const [current] = await tx.select({ value: siteContent.value }).from(siteContent)
        .where(eq(siteContent.key, POLICY_KEY)).for('update')
      if ((decode(current?.value)?.revision ?? null) !== expectedRevision) return false
      const patch = { value: JSON.stringify(policy), updatedBy: userId, updatedAt: new Date() }
      if (current) {
        await tx.update(siteContent).set(patch).where(eq(siteContent.key, POLICY_KEY))
        return true
      }
      const inserted = await tx.insert(siteContent).values({ ...patch, key: POLICY_KEY })
        .onConflictDoNothing({ target: siteContent.key }).returning({ key: siteContent.key })
      return inserted.length === 1
    })
  } catch {
    throw new Error('Could not save intake policy.')
  }
}
