import 'server-only'

import { and, asc, between, eq, gt, inArray, sql } from 'drizzle-orm'
import type { AdminContext } from '../auth/dal'
import { db } from '../db'
import { adminAudit, elections, locations, locationPrecincts, shifts, shiftAssignments, users, volunteers, waitlist } from '../db/schema'
import { SetupError } from '../setup/sites'
import { planSchedule, type Draft, type SchedulePlan, type Snapshot } from './planner'
import { matchesReview, scheduleFingerprint } from './receipts'

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]
const REVIEWED = 'schedule.reviewed'
const COMMITTED = 'schedule.committed'
const unavailable = () => new SetupError('This preview expired, was used, or no longer matches the schedule. Preview again; no changes were saved.')
const subjectFor = (draft: Draft) => draft.op === 'site' ? { type: 'location', id: draft.locationId } : { type: 'election', id: draft.electionId }

async function catalog(tx: Tx | typeof db, only?: string) {
  const rows = await tx.select({
    id: locations.id, slug: locations.slug, kind: locations.kind, name: locations.name,
    street: locations.street, city: locations.city, state: locations.state, postalCode: locations.postalCode,
    latitude: locations.latitude, longitude: locations.longitude,
  }).from(locations).where(only ? eq(locations.id, only) : undefined).orderBy(asc(locations.name), asc(locations.id))
  const codes = await tx.select({ locationId: locationPrecincts.locationId, precinct: locationPrecincts.precinct })
    .from(locationPrecincts).where(only ? eq(locationPrecincts.locationId, only) : undefined).orderBy(asc(locationPrecincts.precinct))
  const precinctsBySite = new Map<string, string[]>()
  for (const row of codes) {
    if (!precinctsBySite.has(row.locationId)) precinctsBySite.set(row.locationId, [])
    precinctsBySite.get(row.locationId)!.push(row.precinct)
  }
  return rows.map((r) => ({ ...r, precincts: precinctsBySite.get(r.id) ?? [] }))
}

export async function scheduleCatalog() {
  const [events, sites] = await Promise.all([
    db.select({
      id: elections.id, slug: elections.slug, name: elections.name, electionDate: elections.electionDate,
      earlyVotingStart: elections.earlyVotingStart, earlyVotingEnd: elections.earlyVotingEnd,
      earlyVotingShifts: elections.earlyVotingShifts, electionDayShifts: elections.electionDayShifts,
      designationDeadlineEarlyVoting: elections.designationDeadlineEarlyVoting,
      designationDeadlineElectionDay: elections.designationDeadlineElectionDay,
      shiftSignupsOpen: elections.shiftSignupsOpen,
    }).from(elections).orderBy(sql`${elections.electionDate} desc`, asc(elections.slug)),
    catalog(db),
  ])
  return { events, sites }
}

async function snapshot(tx: Tx, draft: Draft, now: Date): Promise<Snapshot> {
  const isSite = draft.op === 'site'
  const [election] = !isSite ? await tx.select().from(elections).where(eq(elections.id, draft.electionId)) : []
  const slugTaken = draft.op === 'clone' && (await tx.select({ id: elections.id }).from(elections).where(eq(elections.slug, draft.slug)).limit(1)).length > 0
  const result: Snapshot = { election: election ?? null, slugTaken, sites: [], shifts: [], assignments: [], queue: [] }
  if (draft.op === 'deadline' || (!isSite && !election)) return result
  result.sites = await catalog(tx, isSite ? draft.locationId : undefined)
  const belongs = isSite ? and(eq(shifts.locationId, draft.locationId), gt(shifts.startsAt, now)) : eq(shifts.electionId, draft.electionId)
  const rows = await tx.select({ shift: shifts, electionName: elections.name }).from(shifts)
    .innerJoin(elections, eq(shifts.electionId, elections.id)).where(belongs)
    .orderBy(asc(shifts.shiftDate), asc(shifts.startsAt), asc(shifts.id))
  result.shifts = rows.map(({ shift, electionName }) => ({ ...shift, electionName }))
  if (draft.op === 'clone') return result // Never load people or attendance for a duplicate.
  const effects = draft.op === 'windows'
    ? and(belongs, between(shifts.shiftDate, draft.from, draft.through), draft.locationId ? eq(shifts.locationId, draft.locationId) : eq(locations.kind, draft.kind))
    : belongs
  result.assignments = await tx.select({
    id: shiftAssignments.id, shiftId: shiftAssignments.shiftId, personId: shiftAssignments.volunteerId,
    slot: shiftAssignments.slot, attendance: shiftAssignments.attendance,
  }).from(shiftAssignments).innerJoin(shifts, eq(shiftAssignments.shiftId, shifts.id))
    .innerJoin(locations, eq(shifts.locationId, locations.id)).where(effects).orderBy(asc(shiftAssignments.id))
  result.queue = await tx.select({ id: waitlist.id, shiftId: waitlist.shiftId, personId: waitlist.volunteerId })
    .from(waitlist).innerJoin(shifts, eq(waitlist.shiftId, shifts.id))
    .innerJoin(locations, eq(shifts.locationId, locations.id)).where(effects).orderBy(asc(waitlist.id))
  return result
}

// The existing audit ledger also provides a durable, expiring review receipt.
// It holds only the owner, subject, counts/digest and a commit marker, not the
// draft, volunteers, contact information or provider credentials.
const byActor = (ctx: AdminContext) => ({ actorUserId: ctx.user.userId, actorUsername: ctx.user.username, actorRole: ctx.role, outcome: 'allowed' as const })

// The snapshot is intentionally limited to the edited sites and dates. Check
// every other booking against the proposed final times, including other elections.
async function checkedPlan(tx: Tx, current: Snapshot, draft: Draft, now: Date) {
  const plan = planSchedule(current, draft, { now })
  if (!plan.updates.length || !current.assignments.length) return plan
  const times = plan.updates.map(({ id, next }) => ({ id, starts: next.startsAt, ends: next.endsAt }))
  const removed = plan.deletes.map(({ id }) => id)
  const conflict = await tx.execute(sql`
    with changes as (
      select * from jsonb_to_recordset(${JSON.stringify(times)}::jsonb)
        as r(id uuid, starts timestamptz, ends timestamptz)
    )
    select 1 from changes p
      join shift_assignments a on a.shift_id = p.id
      join shift_assignments b on b.volunteer_id = a.volunteer_id and b.shift_id <> p.id
      join shifts s on s.id = b.shift_id
      left join changes q on q.id = s.id
    where a.attendance <> 'no_show' and b.attendance <> 'no_show'
      and s.id not in (select value::uuid from jsonb_array_elements_text(${JSON.stringify(removed)}::jsonb))
      and p.starts < coalesce(q.ends, s.ends_at) and p.ends > coalesce(q.starts, s.starts_at)
    limit 1`)
  if (conflict.rows.length) throw new SetupError('This change would double-book a volunteer. Review their shifts across elections.')
  return plan
}

export async function previewChange(ctx: AdminContext, draft: Draft) {
  return db.transaction(async (tx) => {
    const now = new Date()
    const current = await snapshot(tx, draft, now)
    const plan = await checkedPlan(tx, current, draft, now)
    const subject = subjectFor(draft)
    const [receipt] = await tx.insert(adminAudit).values({
      ...byActor(ctx), action: REVIEWED, subjectType: subject.type, subjectId: subject.id,
      detail: { fingerprint: scheduleFingerprint(draft, current, plan) },
    }).returning({ id: adminAudit.id })
    return { receipt: receipt.id, review: plan.review }
  }, { isolationLevel: 'repeatable read' })
}

function* groups<T>(values: T[], size = 250) {
  for (let i = 0; i < values.length; i += size) yield values.slice(i, i + size)
}

async function writePlan(tx: Tx, draft: Draft, plan: SchedulePlan) {
  const subject = subjectFor(draft)
  if (plan.electionCreate) {
    const [created] = await tx.insert(elections).values(plan.electionCreate)
      .onConflictDoNothing({ target: elections.slug }).returning({ id: elections.id })
    if (!created) throw unavailable()
    subject.id = created.id
  }
  if (plan.electionUpdate) await tx.update(elections).set(plan.electionUpdate).where(eq(elections.id, subject.id))
  if (plan.siteUpdate) {
    const { id, next: { precincts, ...site } } = plan.siteUpdate
    await tx.update(locations).set(site).where(eq(locations.id, id))
    await tx.delete(locationPrecincts).where(eq(locationPrecincts.locationId, id))
    if (precincts.length) await tx.insert(locationPrecincts).values(precincts.map((precinct) => ({ locationId: id, precinct })))
  }
  for (const keys of groups(plan.deletes.map((shift) => shift.id))) {
    // The release trigger must read the still-existing shift to capture the old
    // time, role, election and location. Never rely on shift-delete cascades
    // for assignment history. The planner rejects recorded attendance.
    await tx.delete(shiftAssignments).where(inArray(shiftAssignments.shiftId, keys))
    await tx.delete(waitlist).where(inArray(waitlist.shiftId, keys))
    await tx.delete(shifts).where(inArray(shifts.id, keys))
  }
  for (const group of groups(plan.updates)) {
    const values = sql.join(group.map(({ id, next: n }) => sql`(${id}::uuid, ${n.locationId}::uuid, ${n.startsAt.toISOString()}::timestamptz, ${n.endsAt.toISOString()}::timestamptz, ${n.sortOrder}::int, ${n.primaryCapacity}::int, ${n.backupCapacity}::int)`), sql`, `)
    // Matched starts stay put; retimed or relocated rows have unused starts at their destination.
    // The database resize trigger still guards occupied seats.
    await tx.execute(sql`update ${shifts} as s set location_id = v.location_id, starts_at = v.starts_at, ends_at = v.ends_at, sort_order = v.sort_order,
      primary_capacity = v.primary_capacity, backup_capacity = v.backup_capacity
      from (values ${values}) as v(id, location_id, starts_at, ends_at, sort_order, primary_capacity, backup_capacity)
      where s.id = v.id`)
  }
  for (const group of groups(plan.adds)) await tx.insert(shifts).values(group.map((row) => ({ ...row, electionId: subject.id })))
  // Election row triggers cover creation and visibility, but not schedule edits.
  // Invalidate once per owner operation, within the same transaction. Do not
  // disclose work on inactive elections or emit one event per shift/person.
  if (draft.op === 'windows' && (plan.adds.length || plan.updates.length || plan.deletes.length)) {
    await tx.execute(sql`select public.integration_queue_event('election.changed') where exists (
      select from public.elections where id=${draft.electionId} and is_active)`)
  } else if (plan.siteUpdate) {
    await tx.execute(sql`select public.integration_queue_event('election.changed') where exists (
      select from public.shifts s join public.elections e on e.id=s.election_id
      where s.location_id=${plan.siteUpdate.id} and e.is_active)`)
  }
  return subject
}

export async function commitChange(ctx: AdminContext, draft: Draft, receipt: string, verifyNotices: (recipients: number) => void) {
  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`set local lock_timeout = '5s'`)
      const [saved] = await tx.select({ detail: adminAudit.detail, createdAt: adminAudit.createdAt })
        .from(adminAudit).where(and(eq(adminAudit.id, receipt), eq(adminAudit.actorUserId, ctx.user.userId), eq(adminAudit.action, REVIEWED))).for('update')
      if (!saved) throw unavailable()
      const [used] = await tx.select({ id: adminAudit.id }).from(adminAudit)
        .where(and(eq(adminAudit.subjectId, receipt), eq(adminAudit.action, COMMITTED))).limit(1)
      if (used) throw unavailable()
      const [owner] = await tx.select({ id: users.id }).from(users)
        .where(and(eq(users.id, ctx.user.userId), eq(users.role, 'owner'), eq(users.isActive, true))).for('share')
      if (!owner || ctx.role !== 'owner' || !ctx.can('setup.manage')) throw new SetupError('You do not have access to that.')
      // A row lock alone does not freeze waitlist insertions or assignment
      // deletions. This rare owner write takes short-lived table write locks;
      // ordinary reads remain available, and a busy writer cannot be starved.
      if (draft.op === 'deadline') await tx.execute(sql`lock table ${elections} in share row exclusive mode`)
      else if (draft.op === 'clone') await tx.execute(sql`lock table ${shifts}, ${elections}, ${locations}, ${locationPrecincts} in share row exclusive mode`)
      else await tx.execute(sql`lock table ${shiftAssignments}, ${waitlist}, ${shifts}, ${elections}, ${locations}, ${locationPrecincts} in share row exclusive mode`)
      const now = new Date()
      const current = await snapshot(tx, draft, now)
      let plan: SchedulePlan
      try { plan = await checkedPlan(tx, current, draft, now) } catch (error) {
        if (error instanceof SetupError) throw unavailable()
        throw error
      }
      if (!matchesReview(saved, scheduleFingerprint(draft, current, plan), now)) throw unavailable()
      verifyNotices(plan.review.recipients)
      const subject = await writePlan(tx, draft, plan)
      await tx.insert(adminAudit).values({
        ...byActor(ctx), action: COMMITTED, subjectType: 'schedule_review', subjectId: receipt,
        detail: { from: draft.op, to: subject.id, reason: `${plan.review.recipients} notice recipients; delivery follows commit.` },
      })
      return { subject, notices: plan.notices }
    })
  } catch (error) {
    const cause = error instanceof Error && error.cause ? error.cause : error
    if (cause && typeof cause === 'object' && 'code' in cause && (cause.code === '55P03' || cause.code === '40P01'))
      throw new SetupError('Another schedule or booking update is in progress. Preview again; no changes were saved.')
    throw error
  }
}

export async function loadNoticeRecipients(ids: string[]) {
  return db.select({ id: volunteers.id, email: volunteers.email, emailSuppressedAt: volunteers.emailSuppressedAt })
    .from(volunteers).where(inArray(volunteers.id, ids))
}
