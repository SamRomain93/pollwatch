import 'server-only'
import { createHash } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '@/lib/db'
import { siteContent } from '@/lib/db/schema'
import { easternDateKey } from '@/lib/time'
import { expireInterestAttempts } from '@/lib/auth/interest-expiry'
import { interestSchema } from '@/lib/interest'

const days = z.number().int().min(30).max(3650).or(z.literal(0))
export const limits = z
  .strictObject({ interests: days, volunteers: days, automatic: z.boolean() })
  .refine((p) => !p.automatic || p.interests + p.volunteers > 0)
export type Limits = z.infer<typeof limits>
export const DEFAULT_LIMITS: Limits = { interests: 0, volunteers: 0, automatic: false }
export const target = interestSchema.shape.email
  .refine((s) => !s.includes('*'))
  .optional()
export const erasure = z.strictObject({
  email: target,
  confirm: z.literal('DELETE'),
  receipt: z.string().regex(/^[0-9a-f]{64}$/),
})
const KEY = 'records.retention.v1'
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]
export type Receipt = { volunteers: number; interests: number; receipt: string }

async function policy(tx: Tx) {
  const [row] = await tx
    .select({ value: siteContent.value })
    .from(siteContent)
    .where(eq(siteContent.key, KEY))
  return row ? limits.parse(JSON.parse(row.value)) : DEFAULT_LIMITS
}
async function guard(tx: Tx, owner: string | null) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('pw:retention'))`)
  if (owner === null) return
  const result = await tx.execute(
    sql`select 1 from users where id=${owner} and role='owner' and is_active for share`,
  )
  if (result.rowCount !== 1) throw Error('Owner access required.')
}
export async function getLimits(owner: string) {
  return db.transaction(async (tx) => {
    await guard(tx, owner)
    return policy(tx)
  })
}
export async function saveLimits(owner: string, input: Limits) {
  const value = JSON.stringify(limits.parse(input))
  return db.transaction(async (tx) => {
    await guard(tx, owner)
    await tx
      .insert(siteContent)
      .values({ key: KEY, value, updatedBy: owner })
      .onConflictDoUpdate({
        target: siteContent.key,
        set: { value, updatedBy: owner, updatedAt: new Date() },
      })
  })
}

// Always recalculate membership in the deleting transaction. The client never supplies IDs.
// A privacy request overrides age, not an administrator role or any upcoming obligation.
async function selectBatch(tx: Tx, settings: Limits, email?: string) {
  const today = easternDateKey(new Date())
  const interestWhere = email
    ? sql`lower(i.email)=${email}`
    : sql`${settings.interests}::int>0
    and i.created_at < now() - make_interval(days=>${settings.interests}::int)`
  const ageWhere = email
    ? sql`lower(v.email)=${email}`
    : sql`${settings.volunteers}::int>0 and greatest(v.created_at,v.updated_at,
    v.consent_at, v.sms_consent_at, v.email_confirmed_at,
    (select greatest(u.last_login_at,u.created_at) from users u where u.volunteer_id=v.id),
    (select max(c.cancelled_at) from cancellations c where c.volunteer_id=v.id),
    (select max(greatest(c.updated_at,e.election_date::timestamptz + interval '2 days')) from volunteer_cycles c join elections e on e.id=c.election_id where c.volunteer_id=v.id),
    (select max(greatest(s.ends_at,a.created_at,a.attendance_at)) from shift_assignments a join shifts s on s.id=a.shift_id where a.volunteer_id=v.id),
    (select max(s.ends_at) from waitlist w join shifts s on s.id=w.shift_id where w.volunteer_id=v.id)
   ) < now() - make_interval(days=>${settings.volunteers}::int)`
  const people = (
    await tx.execute<{ id: string; version: string }>(sql`
    select v.id,v.xmin::text as version from volunteers v where ${ageWhere}
    and not exists(select from users u where u.volunteer_id=v.id and u.role<>'volunteer')
    and not exists(select from volunteer_cycles c join elections e on e.id=c.election_id where c.volunteer_id=v.id and e.election_date>=${today}::date)
    and not exists(select from shift_assignments a join shifts s on s.id=a.shift_id where a.volunteer_id=v.id and s.ends_at>=now())
    and not exists(select from waitlist w join shifts s on s.id=w.shift_id where w.volunteer_id=v.id and s.ends_at>=now())
    order by v.id limit 250 for update of v`)
  ).rows
  const interests = (
    await tx.execute<{ id: string; version: string }>(sql`
    select i.id,i.xmin::text as version from poll_watcher_interests i where ${interestWhere} order by i.id limit 250 for update of i`)
  ).rows
  const receipt = createHash('sha256')
    .update(JSON.stringify([settings, email, people, interests]))
    .digest('hex')
  return {
    people,
    interests,
    summary: { volunteers: people.length, interests: interests.length, receipt },
  }
}

async function erase(tx: Tx, batch: Awaited<ReturnType<typeof selectBatch>>) {
  const ids = JSON.stringify(batch.people.map((row) => row.id))
  const interestIds = JSON.stringify(batch.interests.map((row) => row.id))
  const persons = sql`select value::uuid from jsonb_array_elements_text(${ids}::jsonb)`
  const contacts = sql`select value::uuid from jsonb_array_elements_text(${interestIds}::jsonb)`
  if (batch.people.length) {
    // Block a concurrent role change before relying on the cascade from volunteers to users.
    const accounts = await tx.execute(
      sql`select role from users where volunteer_id in (${persons}) for update`,
    )
    if (accounts.rows.some((r) => r.role !== 'volunteer')) throw Error('Review a new preview.')
    // Disconnect contact details without expiring replay keys or undoing opt-outs.
    const mailboxes = sql`select lower(email) from volunteers where id in (${persons})
      union select lower(email) from users where volunteer_id in (${persons}) and email is not null`
    await tx.execute(
      sql`delete from notification_mail_deliveries where recipient in (${mailboxes})`,
    )
    await tx.execute(sql`update notification_callback_events set subject_key='' where
      (channel='mail' and subject_key in (${mailboxes})) or
      (channel='sms' and subject_key in (select '+1'||cell_phone from volunteers where id in (${persons}) and cell_phone ~ '^[0-9]{10}$'))`)
    // Keep the governance event, not the former volunteer's name or identifier.
    await tx.execute(sql`update admin_audit set detail='{}'::jsonb,subject_id=null where subject_id in (${persons})
      or subject_id in (select id from users where volunteer_id in (${persons}))
      or subject_id in (select id from shift_assignments where volunteer_id in (${persons}))`)
    await tx.execute(
      sql`update admin_audit set actor_username='Former account', actor_user_id=null where actor_user_id in (select id from users where volunteer_id in (${persons}))`,
    )
  }
  await tx.execute(sql`delete from auth_attempts where lower(identifier) in (
    select lower(email) from volunteers where id in (${persons})
    union select lower(username) from users where volunteer_id in (${persons})
    union select lower(email) from users where volunteer_id in (${persons})
    union select lower(email) from poll_watcher_interests where id in (${contacts}) and auth_attempts.kind='interest')`)
  await tx.execute(sql`delete from poll_watcher_interests where id in (${contacts})`)
  await tx.execute(sql`delete from volunteers where id in (${persons})`)
}

async function runBatch(owner: string | null, email?: string, proof?: string) {
  return db.transaction(
    async (tx) => {
      await guard(tx, owner)
      if (owner === null) await tx.execute(expireInterestAttempts)
      const settings = await policy(tx)
      if (owner === null && !settings.automatic) return { interests: 0, volunteers: 0, receipt: '' }
      const batch = await selectBatch(tx, settings, target.parse(email))
      if (proof !== undefined && proof !== batch.summary.receipt)
        throw Error('Records changed. Review a new preview.')
      if (proof !== undefined || owner === null) {
        await erase(tx, batch)
        if (owner === null)
          await tx.execute(sql`insert into cron_runs(job,ok,detail) values ('retention',true,
        jsonb_build_object('interests',${batch.interests.length}::int,'volunteers',${batch.people.length}::int))`)
      }
      return batch.summary
    },
    { isolationLevel: 'serializable' },
  )
}
export function planErasure(owner: string, email?: string) {
  return runBatch(owner, email)
}
export function applyErasure(owner: string, proof: string, email?: string) {
  return runBatch(owner, email, proof)
}
export function scheduledCleanup() {
  return runBatch(null)
}
