'use server'

import { z } from 'zod'
import { revalidatePath } from 'next/cache'
import { changeEnrollment, createElection } from '@/lib/admin/setup'
import { schedule } from '@/lib/setup/schedule'
import { SetupError, siteLimit } from '@/lib/setup/sites'
import { ELECTION_TZ, easternDateKey } from '@/lib/time'

import { adminAction, DENIED, type ActionResult } from '@/lib/admin/action'
import { assignVolunteer, releaseAssignment as releaseAssignmentQuery } from '@/lib/admin/shifts'
import { revisionSchema } from '@/lib/shifts/revision'
import {
  createVolunteer as createVolunteerQuery,
  searchVolunteerOptions,
  updateVolunteerContact,
} from '@/lib/admin/volunteers'
import {
  inviteUser,
  resendInvite as resendInviteQuery,
  setUserActive as setUserActiveQuery,
  setUserRole as setUserRoleQuery,
  setUserScope as setUserScopeQuery,
} from '@/lib/admin/users'
import { canAssignRole, ROLES, ROLE_LABEL } from '@/lib/auth/capabilities'
import { saveContent, type ContentKey, CONTENT_KEYS } from '@/lib/content'
import { sendEmail } from '@/lib/notify/email'
import {
  adminInviteEmail,
  shiftReleasedEmail,
} from '@/lib/notify/templates'
import { formatElectionDate, formatElectionTime } from '@/lib/time'
import { siteUrl } from '@/lib/url'

/**
 * Core admin mutations. Each Server Action module is listed in the invariant checks.
 *
 * None of these trust their caller. `adminAction` re-derives the actor from the
 * session cookie, checks the capability, validates the input, and records the
 * outcome — allowed or denied — before anything reaches the database. The scope
 * check then happens inside the writing statement itself, so there is no
 * separate check that can be forgotten.
 */

const uuid = z.uuid('That does not look like a valid id.')

// ---------------------------------------------------------------------------
// Shifts
// ---------------------------------------------------------------------------

export const assignShift = adminAction(
  'shift.assign',
  'shifts.manage',
  z.object({
    shiftId: uuid, volunteerId: uuid, slot: z.enum(['primary', 'backup']), revision: revisionSchema,
    command: z.literal(true).optional(),
  }),
  async (ctx, input) => {
    const result = await assignVolunteer(ctx.scope, input)

    if (!result.ok) {
      if (result.reason === 'changed') {
        return { ok: false, message: 'The shift time or site changed. Refresh and review it before assigning.' }
      }
      if (input.command && result.reason === 'ineligible') {
        return { ok: false, message: 'This volunteer is no longer available or qualified. Refresh the replacement list.' }
      }
      if (result.reason === 'taken') {
        return { ok: false, message: 'Someone already has that slot. Refresh to see who.' }
      }
      if (result.reason === 'already-booked') {
        return { ok: false, message: 'That volunteer already has a slot on this shift.' }
      }
      if (result.reason === 'closed') {
        return {
          ok: false,
          message: result.message ?? 'Sign-ups are closed for that election.',
        }
      }
      if (result.reason === 'needs-primary') {
        return {
          ok: false,
          message:
            'Assign a poll watcher to this shift first — a backup stands in for someone, so the slot opens once that one is filled.',
        }
      }
      return DENIED
    }

    return {
      ok: true,
      message: `${result.volunteerName} added to ${result.locationName}.`,
      audit: {
        subject: { type: 'shift_assignment', id: result.assignmentId },
        detail: {
          subject: 'Shift assignment',
          location: result.locationName,
          when: formatElectionDate(result.startsAt),
          slot: input.slot,
        },
      },
    }
  },
)

export const releaseShift = adminAction(
  'shift.release',
  'shifts.manage',
  z.object({ assignmentId: uuid }),
  async (ctx, input) => {
    const result = await releaseAssignmentQuery(ctx.scope, input.assignmentId)
    if (!result.ok) return DENIED

    // Tell the volunteer. The delete cascades their reminder rows, so without
    // this they would simply stop hearing about a shift they think they hold.
    const base = await siteUrl()
    await sendEmail(
      shiftReleasedEmail({
        to: result.volunteerEmail,
        name: result.volunteerName,
        locationName: result.locationName,
        date: formatElectionDate(result.startsAt),
        time: `${formatElectionTime(result.startsAt)} – ${formatElectionTime(result.endsAt)}`,
        releasedBy: ctx.user.username,
        contactUrl: `${base}/contact`,
      }),
    )

    return {
      ok: true,
      message: result.promoted
        ? `Released ${result.volunteerName}. ${result.promoted.name} was the backup and is now the poll watcher.`
        : `Released ${result.volunteerName} from ${result.locationName}.`,
      audit: {
        subject: { type: 'shift_assignment', id: input.assignmentId },
        detail: {
          subject: 'Shift assignment',
          location: result.locationName,
          when: formatElectionDate(result.startsAt),
          slot: result.slot,
        },
      },
    }
  },
)

// ---------------------------------------------------------------------------
// Volunteers
// ---------------------------------------------------------------------------

export const updateVolunteer = adminAction(
  'volunteer.update',
  'volunteers.write',
  z.looseObject({ volunteerId: uuid, policyRevision: uuid }),
  async (ctx, input) => {
    const { volunteerId, ...patch } = input
    const result = await updateVolunteerContact(ctx.scope, volunteerId, patch)

    if (!result.ok) {
      if (result.reason === 'invalid' || result.reason === 'storage') return result
      if (result.reason === 'out-of-scope-city') {
        return {
          ok: false,
          field: 'city',
          message:
            'You can leave a volunteer in a city outside your areas, but you cannot move one there.',
        }
      }
      if (result.reason === 'out-of-scope-precinct') {
        return {
          ok: false,
          field: 'precinct',
          message: 'That precinct is outside the area assigned to you.',
        }
      }
      if (result.reason === 'email-taken') {
        return {
          ok: false,
          field: 'email',
          message: 'Another volunteer already uses that address.',
        }
      }
      if (result.reason === 'email-locked') {
        return {
          ok: false,
          field: 'email',
          message:
            'That address is tied to consent, an invitation or a login. Do not transfer it to another address. Ask the volunteer to contact the organizer.',
        }
      }
      return DENIED
    }

    return {
      ok: true,
      message: `Saved ${result.name}.`,
      audit: {
        subject: { type: 'volunteer', id: volunteerId },
        detail: { subject: result.name, fields: result.fields },
      },
    }
  },
)

export const createVolunteer = adminAction(
  'volunteer.create',
  'volunteers.write',
  // Preserve custom question keys. The write helper validates every field under the locked policy.
  z.looseObject({ policyRevision: uuid }),
  async (ctx, input) => {
    if (ctx.scope.kind !== 'county') return DENIED
    const result = await createVolunteerQuery(ctx.scope, input)

    if (!result.ok) {
      if (result.reason === 'invalid' || result.reason === 'storage') return result
      if (result.reason === 'email-taken') {
        return {
          ok: false,
          field: 'email',
          message: 'A volunteer with that address already exists.',
        }
      }
      return DENIED
    }

    return {
      ok: true,
      message: `${result.name} added.`,
      data: { id: result.id },
      audit: { subject: { type: 'volunteer', id: result.id }, detail: { subject: result.name } },
    }
  },
)

// ---------------------------------------------------------------------------
// People
// ---------------------------------------------------------------------------

const roleField = z.enum(ROLES)

export const invitePerson = adminAction(
  'user.invite',
  'users.manage',
  z.object({
    username: z
      .string()
      .trim()
      .min(3, 'Username must be at least 3 characters.')
      .max(40)
      .regex(/^[a-z0-9._-]+$/i, 'Letters, numbers, dots, dashes and underscores only.')
      .toLowerCase(),
    email: z.email('Enter a valid email address.').trim().toLowerCase(),
    role: roleField,
  }),
  async (ctx, input) => {
    // A Super Admin may not mint a peer or an owner. Checked here rather than
    // trusting the dropdown, which the caller controls entirely.
    if (!canAssignRole(ctx.role, input.role)) return DENIED

    const result = await inviteUser(ctx.role, input)
    if (!result.ok) {
      if (result.reason === 'username-taken') {
        return { ok: false, field: 'username', message: 'That username is already taken.' }
      }
      if (result.reason === 'email-taken') {
        return { ok: false, field: 'email', message: 'That address already has an account.' }
      }
      return DENIED
    }

    const base = await siteUrl()
    const sent = await sendEmail(
      adminInviteEmail({
        to: input.email,
        username: result.username,
        role: input.role,
        setPasswordUrl: `${base}/sign-in/reset/confirm?token=${result.token}`,
      }),
    )

    return {
      ok: true,
      message: sent.ok
        ? `Invited ${input.username}. The link is valid for 7 days.`
        : `Created ${input.username}, but the invite email did not send. Use “Resend invite”.`,
      audit: {
        subject: { type: 'user', id: result.userId },
        detail: { subject: input.username, to: ROLE_LABEL[input.role] },
      },
    }
  },
)

export const setPersonRole = adminAction(
  'user.role',
  'users.manage',
  z.object({ userId: uuid, role: roleField }),
  async (ctx, input) => {
    if (!canAssignRole(ctx.role, input.role)) return DENIED

    const result = await setUserRoleQuery(ctx.role, ctx.user.userId, input.userId, input.role)
    if (!result.ok) return DENIED

    return {
      ok: true,
      message: `Role changed to ${ROLE_LABEL[input.role]}. They will need to sign in again.`,
      audit: {
        subject: { type: 'user', id: input.userId },
        detail: { to: ROLE_LABEL[input.role] },
      },
    }
  },
)

export const setPersonScope = adminAction(
  'user.scope',
  'users.manage',
  z.object({
    userId: uuid,
    cities: z.array(z.string().trim().min(1).max(80)).max(30).default([]),
    precincts: z.array(z.string().trim().min(1).max(10)).max(200).default([]),
    locationIds: z.array(uuid).max(200).default([]),
  }),
  async (ctx, input) => {
    const { userId, ...grant } = input
    const result = await setUserScopeQuery(ctx.role, ctx.user.userId, userId, grant)
    if (!result.ok) return DENIED

    const total = grant.cities.length + grant.precincts.length + grant.locationIds.length
    return {
      ok: true,
      message:
        total === 0
          ? 'Saved. With nothing assigned, this captain sees nothing until you add a city, location or precinct.'
          : `Saved ${total} assignment${total === 1 ? '' : 's'}.`,
      audit: {
        subject: { type: 'user', id: userId },
        detail: {
          fields: [
            `${grant.cities.length} cities`,
            `${grant.locationIds.length} locations`,
            `${grant.precincts.length} precincts`,
          ],
        },
      },
    }
  },
)

export const setPersonActive = adminAction(
  'user.active',
  'users.manage',
  z.object({ userId: uuid, isActive: z.boolean() }),
  async (ctx, input) => {
    const result = await setUserActiveQuery(ctx.role, ctx.user.userId, input.userId, input.isActive)
    if (!result.ok) return DENIED

    return {
      ok: true,
      message: input.isActive
        ? 'Account re-enabled.'
        : 'Account disabled and signed out everywhere.',
      audit: {
        subject: { type: 'user', id: input.userId },
        detail: { to: input.isActive ? 'active' : 'disabled' },
      },
    }
  },
)

export const resendPersonInvite = adminAction(
  'user.resendInvite',
  'users.manage',
  z.object({ userId: uuid }),
  async (ctx, input) => {
    const result = await resendInviteQuery(ctx.role, ctx.user.userId, input.userId)
    if (!result.ok) {
      if (result.reason === 'no-email') {
        return { ok: false, message: 'That account has no email address on file.' }
      }
      return DENIED
    }

    const base = await siteUrl()
    const sent = await sendEmail(
      adminInviteEmail({
        to: result.email,
        username: result.username,
        role: result.role,
        setPasswordUrl: `${base}/sign-in/reset/confirm?token=${result.token}`,
      }),
    )

    return {
      ok: sent.ok,
      message: sent.ok
        ? `New invite sent to ${result.email}. Any earlier link no longer works.`
        : 'Could not send the invite email. Check the mail settings and try again.',
      audit: { subject: { type: 'user', id: input.userId }, detail: { subject: result.username } },
    }
  },
)

// ---------------------------------------------------------------------------
// Site wording — owner only
// ---------------------------------------------------------------------------

export const updateContent = adminAction(
  'content.update',
  'content.edit',
  z.object({
    key: z.enum(CONTENT_KEYS as unknown as [ContentKey, ...ContentKey[]]),
    value: z.string().max(20000),
  }),
  async (ctx, input) => {
    await saveContent(input.key, input.value, ctx.user.userId)
    return {
      ok: true,
      message: 'Saved.',
      audit: { subject: { type: 'site_content' }, detail: { subject: input.key } },
    }
  },
)

export type { ActionResult }

/**
 * Look up volunteers for the assign picker.
 *
 * Read-only, so it skips the audit trail — it fires as someone types, and
 * thousands of lookup rows would bury the changes the log exists to record.
 * Capability and scope are enforced exactly as they are for every mutation, and
 * the scope predicate is inside the query, so this cannot return anyone the
 * caller could not already see on their roster.
 */
export const searchAssignable = adminAction(
  'volunteer.search',
  'shifts.manage',
  z.object({ query: z.string().max(80) }),
  async (ctx, input) => {
    const matches = await searchVolunteerOptions(ctx.scope, input.query)
    return { ok: true as const, data: matches }
  },
  { audit: false },
)

// The browser preview is advisory. Only owners may add schedules, and new
// elections are always saved closed. Existing schedules cannot be overwritten.
const newSchedule = adminAction(
  'election.create',
  'setup.manage',
  z.string().max(500_000),
  async (_ctx, payload) => {
    let raw: unknown
    try {
      raw = JSON.parse(payload)
    } catch {
      return { ok: false, message: 'Preview the schedule again.' }
    }
    const parsed = z
      .strictObject({
        zone: z.literal(ELECTION_TZ),
        election: z.record(z.string(), z.unknown()),
        defaultState: z.string().regex(/^(?:[A-Z]{2})?$/).optional(),
        dayCsv: z.string().max(siteLimit),
        earlyCsv: z.string().max(siteLimit),
      })
      .safeParse(raw)
    if (!parsed.success)
      return { ok: false, message: 'Invalid schedule or time zone. Refresh and review the data.' }
    try {
      const { election, dayCsv, earlyCsv, defaultState } = parsed.data
      const plan = schedule([election], dayCsv, earlyCsv, defaultState)
      const { values } = plan.cycles[0]
      if (
        values.shiftSignupsOpen ||
        !values.isActive ||
        values.electionDate < easternDateKey(new Date())
      ) {
        return { ok: false, message: 'Create an upcoming election with sign-ups closed.' }
      }
      const id = await createElection(plan)
      revalidatePath('/admin/setup')
      return {
        ok: true,
        message: `Created ${values.name} with ${plan.shiftCount} shifts. Sign-ups are closed.`,
        audit: { subject: { type: 'election', id }, detail: { subject: values.name } },
      }
    } catch (error) {
      if (error instanceof SetupError) return { ok: false, message: error.message }
      throw error
    }
  },
)

const setStatus = adminAction(
  'election.enrollment',
  'setup.manage',
  z.object({ id: uuid, open: z.enum(['yes', 'no']) }),
  async (_ctx, input) => {
    const open = input.open === 'yes'
    const saved = await changeEnrollment(input.id, open)
    if (!saved)
      return { ok: false, message: 'The election changed or has passed. Reload this page.' }
    revalidatePath('/admin/setup')
    revalidatePath('/polling-locations', 'layout')
    revalidatePath('/register')
    revalidatePath('/')
    const status = open ? 'open' : 'closed'
    return {
      ok: true,
      message: `Sign-ups ${status} for ${saved.name}.`,
      audit: {
        subject: { type: 'election', id: input.id },
        detail: { subject: saved.name, to: status },
      },
    }
  },
)

export async function importSchedule(
  _previous: ActionResult<unknown> | null,
  form: FormData,
): Promise<ActionResult<unknown>> {
  return newSchedule(form.get('schedule'))
}

export async function changeSignups(
  _previous: ActionResult<unknown> | null,
  form: FormData,
): Promise<ActionResult<unknown>> {
  return setStatus({ id: form.get('electionId'), open: form.get('open') })
}
