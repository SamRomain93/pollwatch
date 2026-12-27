'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'

import { adminAction } from '@/lib/admin/action'
import { searchVolunteersForShift } from '@/lib/admin/shifts'
import { requireVolunteer } from '@/lib/auth/dal'
import type { SlotRole } from '@/lib/db/schema'
import { claimSeat, leaveQueue, queueForShift, releaseSeat } from '@/lib/shifts/fill'
import { notifyReplacements } from '@/lib/shifts/notifications'
import { revisionSchema } from '@/lib/shifts/revision'
import type { Refusal, Target } from '@/lib/shifts/store'
import { newSignupsClosed } from '@/lib/signups'

export type ClaimResult = { ok: true } | { ok: false; message: string }

export const searchShiftVolunteers = adminAction('volunteer.search', 'shifts.manage',
  z.object({ shiftId: z.uuid(), query: z.string().max(80) }), async (ctx, input) => ({
    ok: true, data: await searchVolunteersForShift(ctx.scope, input.shiftId, input.query),
  }), { audit: false })

const refused: Record<Refusal['reason'], string> = {
  denied: 'That shift is unavailable.',
  changed: 'The shift time or site changed. Review the updated schedule before signing up.',
  taken: 'All seats of that role are filled. You can join the waitlist if the shift is full.',
  closed: 'Sign-ups are closed.',
  started: 'That shift has already started.',
  'already-booked': 'You already have a record on this shift.',
  'needs-primary': 'A backup seat opens once a poll watcher has signed up.',
  overlap: 'You already have a shift that overlaps these hours.',
  ineligible: 'You are not eligible to sign up for this election. Contact your coordinator.',
}

export async function claimSlot(shiftId: string, slot: SlotRole, revision: string): Promise<ClaimResult> {
  const user = await requireVolunteer()
  if (!revisionSchema.safeParse(revision).success) return { ok: false, message: refused.changed }
  if (!z.uuid().safeParse(shiftId).success || (slot !== 'primary' && slot !== 'backup')) {
    return { ok: false, message: refused.denied }
  }
  const result = await claimSeat(shiftId, slot, { volunteerId: user.volunteerId, signupCutoff: newSignupsClosed, revision })
  if (!result.ok) {
    if ('target' in result && result.target && result.changes.length) refreshShift(result.target)
    return { ok: false, message: ('message' in result && result.message) || refused[result.reason] }
  }
  refreshShift(result.target)
  return { ok: true }
}

export async function releaseSlot(assignmentId: string): Promise<ClaimResult> {
  const user = await requireVolunteer()
  if (!z.uuid().safeParse(assignmentId).success) return { ok: false, message: 'That shift is no longer assigned to you.' }
  const result = await releaseSeat({ volunteerId: user.volunteerId }, assignmentId)
  if (!result) return { ok: false, message: 'That shift is no longer assigned to you.' }
  await notifyReplacements(result.changes)
  refreshShift(result.target)
  return { ok: true }
}

export async function joinWaitlist(shiftId: string, revision: string): Promise<ClaimResult> {
  const user = await requireVolunteer()
  if (!revisionSchema.safeParse(revision).success) return { ok: false, message: refused.changed }
  if (!z.uuid().safeParse(shiftId).success) return { ok: false, message: refused.denied }
  const result = await queueForShift(shiftId, user.volunteerId, newSignupsClosed, revision)
  if (!result.ok) return { ok: false, message: result.message ?? refused[result.reason] }
  refreshShift(result.target)
  return { ok: true }
}

export async function leaveWaitlist(shiftId: string): Promise<ClaimResult> {
  const user = await requireVolunteer()
  if (!z.uuid().safeParse(shiftId).success) return { ok: false, message: refused.denied }
  const target = await leaveQueue(shiftId, user.volunteerId)
  if (target) refreshShift(target)
  return { ok: true }
}

function refreshShift(target: Target) {
  const kind = target.kind === 'early_voting' ? 'early-voting' : 'election-day'
  const base = `/polling-locations/${target.electionSlug}/${kind}`
  revalidatePath(base)
  revalidatePath(`${base}/${target.locationSlug}`)
  revalidatePath('/my-shifts')
  revalidatePath('/admin/coverage')
}
