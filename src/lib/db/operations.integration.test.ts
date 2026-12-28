import { realpathSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Client } from 'pg'
import { db } from './index'
import { listElections } from '@/lib/queries/elections'
import { listCoverage, adminTotals, listVolunteers } from '@/lib/queries/admin'
import { buildBackup } from '@/lib/backup'
import { buildDigest } from '@/lib/notify/digest'

const run = process.env.PW_DRILL_DIR
const county = { kind: 'county' } as const
const isolated = { kind: 'regions' as const, locationIds: [], cities: [], precincts: [] }
let client: Client
const q = async (text: string, params: string[] = []) => (await client.query(text, params)).rows

describe.skipIf(!run)('private disposable cluster only', () => {
  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL!)
    if (
      url.hostname !== '127.0.0.1' ||
      url.pathname !== '/pollwatch_interest_qa' ||
      url.search ||
      url.protocol !== 'postgresql:' ||
      !url.port ||
      !run
    )
      throw Error('Run npm run db:drill -- --tests')
    client = new Client({ connectionString: url.toString(), ssl: false })
    await client.connect()
    expect(realpathSync((await q('show data_directory'))[0].data_directory)).toBe(realpathSync(run))
  })
  afterAll(async () => {
    if (client) await client.end()
  })
  it('distinguishes pending, active and disabled sign-ins on the volunteer roster', async () => {
    const [v] = await q(`insert into volunteers(first_name,last_name,email)
      values ('Account','Example','roster-status@example.test') returning id`)
    const status = async () => (await listVolunteers(county)).find(row => row.id === v.id)?.accountStatus
    try {
      const initial = (await adminTotals(county)).activeAccounts
      expect(await status()).toBe('awaiting confirmation')
      await q(`insert into users(volunteer_id,username,password_hash)
        values ($1,'roster-status','fixture')`, [v.id])
      expect(await status()).toBe('active')
      expect((await adminTotals(county)).activeAccounts).toBe(initial + 1)
      expect((await adminTotals(isolated)).activeAccounts).toBe(0)
      await q('update users set is_active = false where volunteer_id = $1', [v.id])
      expect(await status()).toBe('disabled')
      expect((await adminTotals(county)).activeAccounts).toBe(initial)
      await q('update users set is_active = true where volunteer_id = $1', [v.id])
      expect(await status()).toBe('active')
      expect((await adminTotals(county)).activeAccounts).toBe(initial + 1)
    } finally {
      await q('delete from volunteers where id = $1', [v.id])
    }
  })

  it('shows delivery blocks to staff, the volunteer and standalone administrators without changing eligibility', async () => {
    const { listSuppressedAdmins } = await import('@/lib/notify/suppression')
    const { ownAvailability, crewRoster } = await import('@/lib/crew/store')
    const { renderToStaticMarkup } = await import('react-dom/server')
    const { createElement } = await import('react')
    const { VolunteerRoster } = await import('@/app/admin/volunteers/volunteer-roster')
    const [v] = await q(`insert into volunteers(first_name,last_name,email,confirmed_eligibility) values
      ('New','Example','receipt-qa@example.test',true) returning id`)
    try {
      await q(`insert into users(username,password_hash,email,role) values ('qa-operator','fixture','Owner-QA@example.test','owner')`)
      await q(`insert into notification_mail_suppressions(recipient,reason) values
        ('receipt-qa@example.test','bounced'),('owner-qa@example.test','complained')`)
      const rows = (await listVolunteers(county)).filter(row => row.id === v.id)
      const html = renderToStaticMarkup(createElement(VolunteerRoster, { rows, canEdit: false }))
      expect(html).not.toMatch(/not confirmed/i)
      expect(html).toContain('Eligible')
      expect(rows[0]).toMatchObject({ confirmedResidentVoter: false, confirmedEligibility: true, emailSuppressed: true })
      expect((await ownAvailability(v.id)).person?.emailSuppressedAt).toBeInstanceOf(Date)
      expect((await crewRoster(undefined,'receipt-qa',1)).rows[0]?.emailSuppressedAt).toBeInstanceOf(Date)
      expect(await listSuppressedAdmins()).toContainEqual({ username:'qa-operator', email:'Owner-QA@example.test', role:'owner', reason:'complained' })
    } finally {
      await q(`delete from users where username='qa-operator'`)
      await q(`delete from volunteers where id=$1`,[v.id])
      await q(`delete from notification_mail_suppressions where recipient in ('receipt-qa@example.test','owner-qa@example.test')`)
    }
  })
  it('scopes each history field to visible sites when one person works across regions', async () => {
    const [local] = await q(`select s.id,s.location_id,e.name from shifts s join elections e on e.id=s.election_id order by starts_at limit 1`)
    const [outside] = await q('select id from locations where id<>$1 limit 1', [local.location_id])
    const [e] = await q(`insert into elections(slug,name,kind,election_date) values ('outside','Other election','municipal','2100-01-02') returning id`)
    const [person] = await q(`insert into volunteers(first_name,last_name,email) values ('Scope','Example','scope-regions@example.test') returning id`)
    try {
      const [other] = await q(`insert into shifts(election_id,location_id,shift_date,starts_at,ends_at,sort_order)
        values ($1,$2,'2100-01-02','2100-01-02T10:00Z','2100-01-02T13:00Z',0) returning id`, [e.id, outside.id])
      await q(`insert into shift_assignments(shift_id,volunteer_id,slot) values ($1,$2,'primary'),($3,$2,'primary')`, [local.id,person.id,other.id])
      const visible = await listVolunteers({ ...isolated, locationIds:[local.location_id] })
      expect(visible.find(r => r.id === person.id)).toMatchObject({ shiftCount: 1, electionsServed: 1, lastElection: local.name })
      expect((await listVolunteers(county)).find(r => r.id === person.id)).toMatchObject({ shiftCount: 2, electionsServed: 2, lastElection:'Other election' })
    } finally {
      await q('delete from volunteers where id=$1', [person.id])
      await q('delete from elections where id=$1', [e.id])
    }
  })
  it('counts each shift once, handles opt-outs, no-shows and empty regional scope', async () => {
    const [{ id: shift, election_id: election }] = await q(
      'select id,election_id from shifts order by starts_at limit 1',
    )
    const ids = (
      await q(`insert into volunteers(first_name,last_name,email)
      select 'Counts','Example','counts'||n||'@example.test' from generate_series(1,3) n returning id`)
    ).map((r) => r.id)
    try {
      await q('update elections set shift_signups_open=true where id=$1', [election])
      await q('update shifts set primary_capacity=3,backup_capacity=2 where id=$1', [shift])
      for (const id of ids)
        await q(
          `insert into shift_assignments(shift_id,volunteer_id,slot,attendance)
        values($1,$2,'primary',$3)`,
          [shift, id, id === ids[0] ? 'no_show' : 'pending'],
        )
      const live = { totalSlots: 9, filledSlots: 2 }
      expect((await listElections())[0]).toMatchObject(live)
      expect(await adminTotals(county)).toMatchObject(live)
      expect(await adminTotals(isolated)).toMatchObject({
        totalSlots: 0,
        filledSlots: 0,
        volunteers: 0,
      })
      expect(await listCoverage(isolated)).toEqual([])
      expect((await listCoverage(county)).find((r) => r.kind === 'early_voting')).toMatchObject({
        totalSlots: 5,
        filledSlots: 2,
      })
      expect((await listVolunteers(county))[0]).toMatchObject({
        birthdate: null,
        cellPhone: null,
        city: null,
      })
      expect((await buildBackup(db)).files[0].content).not.toContain('null')
      await q(`update volunteers set first_name='  ＝1' where id=$1`, [ids[0]])
      expect((await buildBackup(db)).files[0].content).toContain("'  ＝1")
      const digest = await buildDigest(
        {
          userId: '',
          username: 'Example',
          email: 'office@example.test',
          role: 'owner',
          scopeCities: [],
          scopePrecincts: [],
          scopeLocationIds: [],
          countyWide: true,
        },
        new Date(0),
      )
      expect(digest).toMatchObject({ totalSlots: 9, openSlots: 7 })
    } finally {
      await q(`delete from volunteers where id=any($1::uuid[])`, ['{' + ids.join(',') + '}'])
      await q('update shifts set primary_capacity=1,backup_capacity=1 where id=$1', [shift])
      await q('update elections set shift_signups_open=false where id=$1', [election])
    }
  })

  it('queues anonymous change events atomically only during the configured capture window', async () => {
    const events = () => q('select * from integration_webhook_outbox order by kind')
    const change = () =>
      q('update elections set shift_signups_open=not shift_signups_open where is_active')
    expect(await events()).toEqual([])
    await q('begin')
    try {
      await change()
      expect(await events()).toEqual([])
      await q(`insert into integration_webhook_capture(destination,enabled_until)
        values(repeat('f',64),now()+interval '10 minutes')`)
      await change()
      const [{ id }] = await q(`insert into volunteers(first_name,last_name,email)
        values('Fictional','Observer','outbox@example.test') returning id`)
      await q(
        `insert into shift_assignments(shift_id,volunteer_id,slot)
        select s.id,$1,'primary' from shifts s join elections e on e.id=s.election_id
        where e.is_active order by s.starts_at limit 1`,
        [id],
      )
      const rows = await events()
      expect(rows.map((row) => row.kind)).toEqual(['assignment.changed', 'election.changed'])
      expect(JSON.stringify(rows)).not.toContain(id)
      expect(JSON.stringify(rows)).not.toMatch(/@example|Fictional|Observer/)
      await q('delete from volunteers where id=$1', [id])
      await q(`update integration_webhook_capture set enabled_until=now()-interval '1 minute'`)
      await change()
      expect(await events()).toEqual(rows)
    } finally {
      await q('rollback')
    }
    expect(await events()).toEqual([])
  })

  it('accepts reviewed paper consent without an address; does not transfer consent on edit', async () => {
    const { randomUUID } = await import('node:crypto')
    const { createDraft } = await import('@/lib/policy/model')
    const { POLICY_KEY } = await import('@/lib/policy')
    const { createVolunteer, updateVolunteerContact } = await import('@/lib/admin/volunteers')
    const revision = randomUUID()
    const policy = {
      ...createDraft(),
      fields: { ...createDraft().fields, cellPhone: 'optional' },
      reviewed: true,
      registrationOpen: true,
      jurisdiction: 'Practice',
      contactEmail: 'office@example.test',
      privacyNotice: 'No outside contact.',
      terms: 'Practice.',
      registrationConsent: 'Record my registration.',
      eligibilityText: 'I qualify.',
      revision,
      questions: [{ id: 'language', kind: 'text', mode: 'required', label: 'Preferred language' }],
    }
    const form = {
      firstName: 'River',
      lastName: 'Example',
      email: 'paper@example.test',
      confirmedEligibility: 'on',
      consent: 'on',
      policyRevision: revision,
      'question.language': 'French',
      birthdate: '1990-01-01',
    }
    await q('insert into site_content(key,value) values($1,$2)', [
      POLICY_KEY,
      JSON.stringify(policy),
    ])
    try {
      expect(
        await createVolunteer(county, { ...form, policyRevision: randomUUID() }),
      ).toMatchObject({ ok: false })
      const created = await createVolunteer(county, form)
      expect(created.ok).toBe(true)
      if (!created.ok) return
      expect(
        await q('select answers, birthdate, street, sms_consent_at from volunteers where id=$1', [
          created.id,
        ]),
      ).toEqual([
        { answers: { language: 'French' }, birthdate: null, street: null, sms_consent_at: null },
      ])
      expect(
        await updateVolunteerContact(county, created.id, { ...form, email: 'other@example.test' }),
      ).toMatchObject({ ok: false, reason: 'email-locked' })
      const previous = '2025550142'
      await q(`update volunteers set cell_phone=$2, sms_consent_text='past', sms_consent_at=now() where id=$1`, [created.id, previous])
      await q(`insert into notification_callback_events(channel,source,event_id,subject_key)
        values ('sms','edit-test','old',$1), ('sms','edit-test','other',$2)`, ['+1' + previous, '+1' + '2025550143'])
      await q(`insert into notification_sms_stops(sender,phone) values ('edit-test',$1)`, ['+1' + previous])
      expect(
        await updateVolunteerContact(county, created.id, { ...form, firstName: 'Forest', cellPhone: '2025550144' }),
      ).toMatchObject({ ok: true })
      expect(await q(`select cell_phone, sms_consent_at, sms_consent_text from volunteers where id=$1`, [created.id]))
        .toEqual([{ cell_phone: '2025550144', sms_consent_at: null, sms_consent_text: null }])
      expect(await q(`select event_id,subject_key from notification_callback_events where source='edit-test' order by event_id`))
        .toEqual([{ event_id: 'old', subject_key: '' }, { event_id: 'other', subject_key: '+1' + '2025550143' }])
      expect(await q(`select phone from notification_sms_stops where sender='edit-test'`)).toEqual([{ phone: '+1' + previous }])
      expect(await q('select email,first_name from volunteers where id=$1', [created.id])).toEqual([
        { first_name: 'Forest', email: form.email },
      ])
    } finally {
      await q('delete from site_content where key=$1', [POLICY_KEY])
      await q(`delete from notification_callback_events where source='edit-test'`)
      await q(`delete from notification_sms_stops where sender='edit-test'`)
      await q("delete from volunteers where email in ('paper@example.test','other@example.test')")
    }
  })
  it('erases only expired inactive people; checks changed preview, holds, cascades and audit redaction', async () => {
    const { planErasure, applyErasure, saveLimits, scheduledCleanup, DEFAULT_LIMITS } =
      await import('@/lib/admin/retention')
    const [{ id: owner }] = await q(
      `insert into users(username,password_hash,role) values('drill-admin','disabled','owner') returning id`,
    )
    const mail = 'old@example.test'
    const hold = 'hold@example.test'
    const [{ id: old }, { id: active }] = await q(
      `insert into volunteers(first_name,last_name,email,created_at,updated_at)
      select 'Old','Example',email,now()-interval '100 days',now()-interval '100 days' from unnest(array[$1::text,$2::text]) email returning id`,
      [mail, hold],
    )
    const [{ id: acct }] = await q(
      `insert into users(username,password_hash,role,volunteer_id,created_at) values('old-person','disabled','volunteer',$1,now()-interval '100 days') returning id`,
      [old],
    )
    await q(
      `insert into sessions(user_id,token_hash,expires_at) values ($1,'expired',now()-interval '60 days')`,
      [acct],
    )
    await q(`insert into auth_attempts(kind,identifier,ip_hash) values ('interest',$1,'fake')`, [
      mail,
    ])
    await q(`update volunteers set cell_phone='2025550100' where id=$1`, [old])
    await q(
      `insert into notification_mail_deliveries(source,message_id,recipient) values ('test','receipt',$1)`,
      [mail],
    )
    await q(
      `insert into notification_callback_events(channel,source,event_id,subject_key) values ('mail','test','one',$1),('sms','test','two','+12025550100')`,
      [mail],
    )
    await q(`insert into notification_mail_suppressions(recipient,reason) values($1,'bounced')`, [
      mail,
    ])
    await q(`insert into notification_sms_stops(sender,phone) values('test','+12025550100')`)
    await q(
      `insert into admin_audit(actor_username,actor_role,action,outcome,subject_id,detail) values('drill-admin','owner','volunteer.create','allowed',$1,'{"subject":"Old Example"}')`,
      [old],
    )
    await q(`insert into admin_audit(actor_username,actor_role,action,outcome,subject_id,detail)
      values ('drill-admin','owner','volunteer.create','allowed',$1,'{"subject":"Old Example"}')`, [active])
    await q(
      `insert into volunteer_cycles(volunteer_id,election_id) select $1,id from elections limit 1`,
      [active],
    )
    await q(
      `insert into poll_watcher_interests(first_name,last_name,email,consent_text,created_at) values ('Old','Example',$1,'Test',now()-interval '120 days')`,
      [mail],
    )
    try {
      expect(await scheduledCleanup()).toMatchObject({ interests: 0, volunteers: 0 })
      await saveLimits(owner, { interests: 45, volunteers: 60, automatic: false })
      const plan = await planErasure(owner)
      expect(plan).toMatchObject({ interests: 1, volunteers: 1 })
      expect((await planErasure(owner, hold)).volunteers).toBe(0)
      await q('update volunteers set updated_at=now() where id=$1', [old])
      await expect(applyErasure(owner, plan.receipt)).rejects.toThrow(/preview/i)
      const one = await planErasure(owner, mail)
      expect(one).toMatchObject({ interests: 1, volunteers: 1 })
      expect(await applyErasure(owner, one.receipt, mail)).toMatchObject({
        interests: 1,
        volunteers: 1,
      })
      for (const table of [
        'sessions',
        'users',
        'volunteers',
        'auth_attempts',
        'poll_watcher_interests',
      ]) {
        const condition = {
          sessions: "token_hash='expired'",
          users: "username='old-person'",
          volunteers: "email='old@example.test'",
          auth_attempts: "identifier='old@example.test'",
          poll_watcher_interests: "email='old@example.test'",
        }[table]
        expect(await q(`select 1 from ${table} where ${condition}`)).toHaveLength(0)
      }
      expect(await q(`select subject_id from admin_audit where detail->>'subject'='Old Example'`))
        .toEqual([{ subject_id: active }])
      expect(
        await q(`select 1 from notification_mail_deliveries where recipient=$1`, [mail]),
      ).toHaveLength(0)
      const events = await q(`select event_id,subject_key from notification_callback_events where source='test' order by event_id`)
      expect(events).toEqual([{ event_id: 'one', subject_key: '' }, { event_id: 'two', subject_key: '' }])
      expect(await q(`insert into notification_callback_events(channel,source,event_id,subject_key)
        values ('mail','test','one',$1) on conflict do nothing returning event_id`, [mail])).toHaveLength(0)
      expect(
        await q(`select 1 from notification_mail_suppressions where recipient=$1`, [mail]),
      ).toHaveLength(1)
      expect(await q(`select 1 from notification_sms_stops where sender='test'`)).toHaveLength(1)
      await q(
        `insert into poll_watcher_interests(first_name,last_name,email,consent_text,created_at) values('Auto','Example',$1,'Test',now()-interval '31 days')`,
        [mail],
      )
      await saveLimits(owner, { interests: 30, volunteers: 60, automatic: true })
      expect(await scheduledCleanup()).toMatchObject({ interests: 1, volunteers: 0 })
      expect(await q('select 1 from volunteers where id=$1', [active])).toHaveLength(1)
      await expect(planErasure(active)).rejects.toThrow()
    } finally {
      await saveLimits(owner, DEFAULT_LIMITS)
      await q('delete from volunteers where email in ($1,$2)', [mail, hold])
      await q('delete from users where id=$1', [owner])
    }
  })
})
