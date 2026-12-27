import 'server-only'

import { and, eq, isNull, ne, sql } from 'drizzle-orm'
import { generateToken, hashToken } from '@/lib/auth/password'
import type { SessionUser } from '@/lib/auth/session'
import { db } from '@/lib/db'
import { authTokens, elections, users, volunteerCycles, volunteers } from '@/lib/db/schema'
import { confirmationStatus, sendEmail } from '@/lib/notify/email'
import { canCollect } from '@/lib/policy'
import { redactEmails } from '@/lib/redact'
import { easternDateKey } from '@/lib/time'
import { siteUrl } from '@/lib/url'
import { buildInviteEmail } from './invite-copy'
import { invitationReceipt } from './invite-permission'
import { auditCrew, contactFields, pendingActivation } from './store'
import { inviteEligibility } from './workflow'

const TOKEN_TTL = 7 * 24 * 60 * 60 * 1000

type Outcome = 'accepted' | 'simulated' | 'skipped' | 'unconfirmed'

async function readCandidate(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], id: string) {
  const [person] = await tx.select({ ...contactFields, pendingActivation: pendingActivation(new Date()) })
    .from(volunteers).where(eq(volunteers.id, id)).for('update')
  if (!person) return null
  const [account] = await tx.select({ active: users.isActive, id: users.id }).from(users).where(eq(users.volunteerId, id)).for('share')
  // Standalone admin addresses and other linked accounts must not turn into a second login.
  const [other] = await tx.select({ id: users.id }).from(users).where(and(
    sql`lower(btrim(${users.email})) = ${person.email.toLowerCase().trim()}`, account ? ne(users.id, account.id) : undefined,
  )).limit(1)
  return { person, account, collision: Boolean(other) }
}

export async function sendCrewInvites(actor: SessionUser, electionId: string, ids: string[]) {
  const base = await siteUrl()
  const counts: Record<Outcome, number> = { accepted: 0, simulated: 0, skipped: 0, unconfirmed: 0 }
  for (const id of ids) {
    if (!(await canCollect())) { counts.skipped++; continue }
    const claim = await db.transaction(async tx => {
      const [election] = await tx.select({ name: elections.name, date: elections.electionDate, active: elections.isActive })
        .from(elections).where(eq(elections.id, electionId)).for('share')
      const skip = async (reason: string) => {
        await auditCrew(tx, actor, 'crew.invite.skipped', 'volunteer', id, { electionId, reason })
        return null
      }
      if (!election?.active || election.date < easternDateKey(new Date())) return skip('Election is not active and upcoming')
      const candidate = await readCandidate(tx, id)
      if (!candidate || candidate.collision) return skip('Missing contact or email attached to another account')
      const { person, account } = candidate
      const [cycle] = await tx.select({ invitedAt: volunteerCycles.invitedAt, approval: volunteerCycles.approval,
        credential: volunteerCycles.credential }).from(volunteerCycles).where(and(
        eq(volunteerCycles.volunteerId, id), eq(volunteerCycles.electionId, electionId),
      )).for('update')
      if (cycle?.approval === 'declined' || cycle?.credential === 'revoked') return skip('Ineligible for this election')
      const mode = inviteEligibility({ ...invitationReceipt(person), emailSuppressedAt: person.emailSuppressedAt,
        pendingActivation: person.pendingActivation, existingAccount: Boolean(account),
        accountActive: account?.active ?? null, invitedAt: cycle?.invitedAt ?? null })
      if (mode !== 'activate' && mode !== 'sign-in') return skip(mode)
      const now = new Date()
      // Reserve once before any network work. An unknown provider outcome is not retried automatically.
      await tx.insert(volunteerCycles).values({ volunteerId: id, electionId, invitedAt: now, updatedAt: now })
        .onConflictDoUpdate({ target: [volunteerCycles.electionId, volunteerCycles.volunteerId], set: { invitedAt: now, updatedAt: now } })
      const token = mode === 'activate' ? generateToken() : undefined
      let tokenId: string | undefined
      if (token) {
        const [created] = await tx.insert(authTokens).values({ volunteerId: id, purpose: 'confirm_email',
          tokenHash: hashToken(token), expiresAt: new Date(now.getTime() + TOKEN_TTL),
        }).returning({ id: authTokens.id })
        tokenId = created.id
      }
      await auditCrew(tx, actor, 'crew.invite.reserved', 'volunteer', id, { electionId, reason: mode })
      return { email: person.email, firstName: person.firstName, election: election.name, accountId: account?.id, token, tokenId }
    })
    if (!claim) { counts.skipped++; continue }
    let status: Outcome = 'skipped'
    try {
      // Read again immediately before transport. This catches an opt-out, a
      // suppression, login activation, or address changed after reservation.
      const ready = await db.transaction(async tx => {
        const latest = await readCandidate(tx, id)
        if (!latest || latest.collision || latest.person.email !== claim.email || latest.account?.id !== claim.accountId) return false
        // A new activation has its own pending token, so check that token by id below.
        const mode = inviteEligibility({ ...invitationReceipt(latest.person), emailSuppressedAt: latest.person.emailSuppressedAt,
          pendingActivation: false, existingAccount: Boolean(latest.account), accountActive: latest.account?.active ?? null, invitedAt: null })
        if (mode !== (claim.token ? 'activate' : 'sign-in')) return false
        if (!claim.tokenId) return true
        const [token] = await tx.select({ id: authTokens.id }).from(authTokens).where(and(
          eq(authTokens.id, claim.tokenId), isNull(authTokens.usedAt),
        )).limit(1)
        return Boolean(token)
      })
      if (ready && await canCollect()) {
        const result = await sendEmail(buildInviteEmail(base, claim, claim.token), { maxAttempts: 1 })
        status = result.ok
          ? confirmationStatus(result.id) === 'simulated' ? 'simulated' : 'accepted'
          : result.suppressed ? 'skipped' : 'unconfirmed'
      }
      if (status === 'skipped' && claim.tokenId) {
        await db.delete(authTokens).where(and(eq(authTokens.id, claim.tokenId), isNull(authTokens.usedAt)))
      }
    } catch (error) {
      status = 'unconfirmed'
      console.error('[crew invite transport]', redactEmails(error))
    }
    counts[status]++
    try {
      await db.transaction(tx => auditCrew(tx, actor, `crew.invite.${status}`, 'volunteer', id, { electionId }))
    } catch (error) {
      // The reservation is already durable; do not repeat a possibly delivered email.
      console.error('[crew invite outcome audit]', redactEmails(error))
    }
  }
  return counts
}
