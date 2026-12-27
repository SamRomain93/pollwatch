import 'server-only'

import { and, eq, gte, sql } from 'drizzle-orm'
import type { SessionUser } from '@/lib/auth/session'
import { db } from '@/lib/db'
import { elections, users, volunteerCycles, volunteers } from '@/lib/db/schema'
import { lockedPolicy, validateRegistration, withPolicyRevision } from '@/lib/policy'
import { COLLECTION_CLOSED, POLICY_CHANGED, permitsCollection } from '@/lib/policy/model'
import { easternDateKey } from '@/lib/time'
import { invitationMetadata, invitationPreference } from './invite-permission'
import { auditCrew, idSchema, profileFields, type Tx } from './store'
import { parseAvailability, registrationComplete } from './workflow'

type VolunteerSession = SessionUser & { volunteerId: string }

async function lockOwnVolunteer(tx: Tx, actor: VolunteerSession) {
  const [person] = await tx.select({ ...profileFields, answers: volunteers.answers, email: volunteers.email })
    .from(volunteers).where(eq(volunteers.id, actor.volunteerId)).for('update')
  if (!person) return null
  const [account] = await tx.select({ id: users.id }).from(users).where(and(
    eq(users.id, actor.userId), eq(users.volunteerId, actor.volunteerId), eq(users.isActive, true), eq(users.role, 'volunteer'),
  )).for('share')
  return account ? person : null
}

export async function writeAvailability(actor: VolunteerSession, electionId: string, raw: string) {
  return db.transaction(async tx => {
    const [election] = await tx.select().from(elections).where(eq(elections.id, electionId)).for('share')
    const now = new Date()
    const today = easternDateKey(now)
    if (!election?.isActive || election.electionDate < today) return { error: 'Availability is closed for this election.' }
    const person = await lockOwnVolunteer(tx, actor)
    if (!person) return { error: 'Sign in with an active volunteer account.' }
    const parsed = parseAvailability(raw, election, today)
    if ('error' in parsed) return parsed
    const key = and(eq(volunteerCycles.electionId, electionId), eq(volunteerCycles.volunteerId, actor.volunteerId))
    const [cycle] = await tx.select({ availability: volunteerCycles.availability }).from(volunteerCycles).where(key).for('update')
    const availability = [...(cycle?.availability ?? []).filter(w => w.date < today), ...parsed.windows]
    await tx.insert(volunteerCycles).values({ electionId, volunteerId: actor.volunteerId, availability, updatedAt: now })
      .onConflictDoUpdate({ target: [volunteerCycles.electionId, volunteerCycles.volunteerId], set: { availability, updatedAt: now } })
    return { message: 'Availability saved. This does not book a shift.' }
  })
}

export async function writeInvitePreference(actor: VolunteerSession, enabled: boolean) {
  return db.transaction(async tx => {
    if (enabled && !permitsCollection(await lockedPolicy(tx))) return { error: COLLECTION_CLOSED }
    const person = await lockOwnVolunteer(tx, actor)
    if (!person?.emailConfirmedAt || person.email !== actor.email) return { error: 'Sign in with your confirmed volunteer email.' }
    const now = new Date()
    const answers = invitationPreference(person.answers, person.email, enabled, now)
    // A fresh verified preference can change invitation consent, never a global delivery block.
    const mailbox = person.email.trim().toLowerCase()
    await tx.execute(enabled
      ? sql`delete from public.notification_invite_stops where recipient=${mailbox}`
      : sql`insert into public.notification_invite_stops(recipient) values(${mailbox}) on conflict do nothing`)
    await tx.update(volunteers).set({ answers, updatedAt: now }).where(eq(volunteers.id, actor.volunteerId))
    await auditCrew(tx, actor, 'crew.email-preference', 'volunteer', actor.volunteerId, { to: enabled ? 'opted in' : 'opted out' })
    return { message: enabled ? 'Election invitation emails are enabled.' : 'Election invitation emails are disabled.' }
  })
}

type Completion = { ok: true } | { ok: false; errors: Record<string, string>; values?: Record<string, string> }
const rejected = (message: string): Completion => ({ ok: false, errors: { _form: message } })

export async function finishOwnRegistration(actor: VolunteerSession, electionId: string, form: FormData): Promise<Completion> {
  const revision = idSchema.safeParse(form.get('policyRevision'))
  if (!revision.success) return rejected(POLICY_CHANGED)
  const result = await withPolicyRevision<Completion>(revision.data, async (policy, tx) => {
    if (!permitsCollection(policy)) return rejected(COLLECTION_CLOSED)
    const [open] = await tx.select({ id: elections.id }).from(elections)
      .where(and(eq(elections.id, electionId), eq(elections.isActive, true), eq(elections.shiftSignupsOpen, true),
        gte(elections.electionDate, easternDateKey(new Date())))).for('share')
    if (!open) return rejected(COLLECTION_CLOSED)

    const person = await lockOwnVolunteer(tx, actor)
    if (!person?.emailConfirmedAt || person.email !== actor.email) return rejected('Sign in with your confirmed volunteer email.')
    if (registrationComplete(person)) return rejected('This profile is already complete. Ask an organizer for corrections.')
    const input = Object.fromEntries(form)
    if (typeof input.email !== 'string' || input.email.trim().toLowerCase() !== person.email.trim().toLowerCase()) {
      return { ok: false, errors: { email: 'Use the verified email linked to this account.' } }
    }
    const validated = validateRegistration(policy, { ...input, email: person.email })
    if (!validated.ok) return validated

    // Never rewrite the verified email. Use only validator-owned fields and
    // retain separately recorded invitation permissions (including opt-outs).
    const { email: verifiedEmail, answers, ...profile } = validated.data
    if (verifiedEmail !== person.email.trim().toLowerCase()) return rejected('Sign in with your confirmed volunteer email.')
    await tx.update(volunteers).set({ ...profile, answers: { ...answers, ...invitationMetadata(person.answers) }, updatedAt: profile.consentAt })
      .where(eq(volunteers.id, actor.volunteerId))
    await auditCrew(tx, actor, 'crew.profile.completed', 'volunteer', actor.volunteerId, { policyRevision: policy.revision })
    return { ok: true }
  })
  return result ?? rejected(POLICY_CHANGED)
}
