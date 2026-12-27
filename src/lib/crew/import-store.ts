import 'server-only'

import { and, eq, inArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import { ROLE_SCOPE, roleHas } from '@/lib/auth/capabilities'
import type { SessionUser } from '@/lib/auth/session'
import { adminAudit, users, volunteers } from '@/lib/db/schema'
import { withPolicyRevision } from '@/lib/policy'
import { POLICY_CHANGED, permitsCollection } from '@/lib/policy/model'
import { markExisting, parseCrewCsv, reviewFingerprint, type ImportRow } from './imports'
import { importedInvitation } from './invite-permission'
import { auditCrew, auditFields, REQUEST_CLOSED, type Tx } from './store'

const PREVIEW = 'crew.import.preview'
const CONFIRM = 'crew.import.confirm'
const RECEIPT_TTL = 15 * 60 * 1000
const receiptSchema = z.object({ revision: z.uuid(), fingerprint: z.string().length(64), lines: z.array(z.number().int().min(2)).max(100) })
const DENIED = 'You do not have access to county crew management.'

type ImportError = { error: string }

async function lockedCrewActor(tx: Tx, actor: SessionUser) {
  const [account] = await tx.select({ role: users.role, username: users.username }).from(users).where(and(
    eq(users.id, actor.userId), eq(users.isActive, true),
  )).for('share')
  return account && account.role === actor.role && ROLE_SCOPE[account.role] === 'county' && roleHas(account.role, 'users.manage')
    ? { ...account, userId: actor.userId } : null
}

async function collisions(emails: string[], tx: Tx) {
  if (!emails.length) return new Set<string>()
  const contactEmail = sql<string>`lower(btrim(${volunteers.email}))`
  const accountEmail = sql<string>`lower(btrim(${users.email}))`
  const people = await tx.select({ email: contactEmail }).from(volunteers).where(inArray(contactEmail, emails))
  const accounts = await tx.select({ email: accountEmail }).from(users).where(inArray(accountEmail, emails))
  const blocked = await tx.execute<{ email: string }>(sql`
    select recipient as email from public.notification_invite_stops where recipient in ${emails}
    union select recipient as email from public.notification_mail_suppressions where recipient in ${emails}`)
  return new Set([...people, ...accounts, ...blocked.rows].map(r => r.email))
}

export async function previewImport(actor: SessionUser, source: string, revision: string) {
  const parsed = parseCrewCsv(source)
  if (parsed.error) return { error: parsed.error }
  const result = await withPolicyRevision<ImportError | { rows: ImportRow[]; receipt: string | null }>(revision, async (policy, tx) => {
    if (!permitsCollection(policy)) return { error: REQUEST_CLOSED }
    const currentActor = await lockedCrewActor(tx, actor)
    if (!currentActor) return { error: DENIED }
    const emails = parsed.rows.filter(r => r.status === 'ready').map(r => r.email)
    const rows = markExisting(parsed.rows, await collisions(emails, tx))
    const lines = rows.filter(r => r.status === 'ready').map(r => r.line)
    if (!lines.length) return { rows, receipt: null }
    const [receipt] = await tx.insert(adminAudit).values({
      ...auditFields(currentActor), action: PREVIEW, outcome: 'allowed', subjectType: 'crew_import',
      detail: { revision: policy.revision, fingerprint: reviewFingerprint(parsed.rows), lines,
        reason: `${lines.length} ready; ${rows.length - lines.length} skipped` },
    }).returning({ id: adminAudit.id })
    return { rows, receipt: receipt.id }
  })
  return result ?? { error: POLICY_CHANGED }
}

export async function confirmImport(actor: SessionUser, source: string, receipt: string, revision: string) {
  const parsed = parseCrewCsv(source)
  if (parsed.error) return { error: parsed.error }
  const result = await withPolicyRevision<ImportError | { created: number; skipped: number }>(revision, async (policy, tx) => {
    if (!permitsCollection(policy)) return { error: REQUEST_CLOSED }
    const currentActor = await lockedCrewActor(tx, actor)
    if (!currentActor) return { error: DENIED }
    // Lock the preview receipt so double submissions cannot consume it twice.
    const [preview] = await tx.select({ createdAt: adminAudit.createdAt, detail: adminAudit.detail }).from(adminAudit).where(and(
      eq(adminAudit.id, receipt), eq(adminAudit.actorUserId, actor.userId), eq(adminAudit.action, PREVIEW),
    )).for('update')
    const data = receiptSchema.safeParse(preview?.detail)
    if (!preview || Date.now() - preview.createdAt.getTime() > RECEIPT_TTL ||
      !data.success || data.data.revision !== policy.revision || data.data.fingerprint !== reviewFingerprint(parsed.rows)) {
      return { error: 'This preview is expired or no longer matches the CSV or intake policy. Preview the file again.' }
    }
    const [used] = await tx.select({ id: adminAudit.id }).from(adminAudit).where(and(
      eq(adminAudit.subjectId, receipt), eq(adminAudit.action, CONFIRM),
    )).limit(1)
    if (used) return { error: 'This preview has already been confirmed.' }
    const lines = new Set(data.data.lines)
    const candidates = parsed.rows.filter(r => r.status === 'ready' && lines.has(r.line))
    const existing = await collisions(candidates.map(r => r.email), tx)
    let created = 0
    for (const row of candidates) {
      if (existing.has(row.email)) continue
      const [person] = await tx.insert(volunteers).values({
        firstName: row.firstName, lastName: row.lastName, email: row.email,
        answers: importedInvitation(row.email, row.consentAt, row.consentText),
      }).onConflictDoNothing({ target: volunteers.email }).returning({ id: volunteers.id })
      if (!person) continue
      await auditCrew(tx, currentActor, 'crew.import.contact', 'volunteer', person.id,
        { previewId: receipt, csvLine: row.line, reason: 'Imported with explicit email-invitation consent; registration not asserted.' })
      created++
    }
    const skipped = parsed.rows.length - created
    await auditCrew(tx, currentActor, CONFIRM, 'crew_import', receipt, { reason: `${created} imported; ${skipped} skipped` })
    return { created, skipped }
  })
  return result ?? { error: POLICY_CHANGED }
}
