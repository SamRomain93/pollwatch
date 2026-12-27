import { realpathSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Client } from 'pg'
import { createDraft } from '@/lib/policy/model'
import { POLICY_KEY } from '@/lib/policy'
import { applyErasure, planErasure, scheduledCleanup } from '@/lib/admin/retention'
import { previewImport, confirmImport } from '@/lib/crew/import-store'
import { CSV_HEADER } from '@/lib/crew/imports'
import { writeInvitePreference } from '@/lib/crew/availability-store'
import { invitationReceipt, importedInvitation } from '@/lib/crew/invite-permission'
import { crewPerson } from '@/lib/crew/store'
import { isEmailSuppressed } from '@/lib/notify/delivery-store'

const run = process.env.PW_DRILL_DIR
let client: Client
const q = async (text: string, params: string[] = []) => (await client.query(text, params)).rows
const revision = randomUUID()
const email = 'withdraw@example.test'
const legacy = 'blocked@example.test'
const text = 'I agree to email election invitations from Example Organizer.'
const date = '2020-01-02T00:00:00Z'
const source = `${CSV_HEADER}\nTaylor,Example,${email},${date},${text}\nLee,Example,${legacy},${date},${text}`

describe.skipIf(!run)('address preferences in the disposable release cluster', () => {
  beforeAll(async () => {
    const target = new URL(process.env.DATABASE_URL!)
    if (!run || target.protocol !== 'postgresql:' || target.hostname !== '127.0.0.1' || !target.port ||
        target.pathname !== '/pollwatch_interest_qa' || target.search) throw Error('Use db:drill -- --tests')
    client = new Client({connectionString:target.href, ssl:false})
    await client.connect()
    expect(realpathSync((await q('show data_directory'))[0].data_directory)).toBe(realpathSync(run))
  })
  afterAll(async () => { await client?.end() })

  it('expires orphan interest budgets separately from profile retention', async () => {
    await q(`insert into auth_attempts(kind,identifier,ip_hash,created_at) values
      ('interest','orphan@example.test','test',now()-interval '61 minutes'),
      ('interest','orphan@example.test','test',now()-interval '10 minutes'),
      ('sign_in','orphan@example.test','test',now()-interval '61 minutes')`)
    try {
      await scheduledCleanup()
      expect(await q(`select kind from auth_attempts where identifier='orphan@example.test' order by kind::text`)).toEqual([{kind:'interest'},{kind:'sign_in'}])
    } finally {
      await q(`delete from auth_attempts where identifier='orphan@example.test'`)
    }
  })

  it('honors withdrawal and global suppression after erasure, old reimports and new registration', async () => {
    const [owner] = await q(`insert into users(username,password_hash,role) values('preferences-owner','unused','owner') returning id`)
    const actor = {userId:owner.id, username:'preferences-owner', role:'owner', email:null, volunteerId:null, firstName:null, lastName:null} as const
    const register = async () => {
      const [person] = await q(`update volunteers set email_confirmed_at=now() where email=$1 returning id`,[email])
      const [login] = await q(`insert into users(username,password_hash,role,volunteer_id) values ('verified-vol','unused','volunteer',$1) returning id`,[person.id])
      return {...actor,role:'volunteer',username:'verified-vol',email,volunteerId:person.id,userId:login.id} as const
    }
    const policy = {...createDraft(), revision, reviewed:true, registrationOpen:true, jurisdiction:'Example',
      contactEmail:'office@example.test', privacyNotice:'Practice only.', terms:'Practice conditions.',
      registrationConsent:'Record my registration.', eligibilityText:'I meet the requirements.'}
    await q('insert into site_content(key,value) values($1,$2)',[POLICY_KEY,JSON.stringify(policy)])
    try {
      const review = await previewImport(actor,source,revision)
      if (!('receipt' in review) || !review.receipt) throw Error('Expected two contacts ready to import')
      expect(await confirmImport(actor,source,review.receipt,revision)).toMatchObject({created:2})
      const volunteer = await register()
      await q('update site_content set value=$2 where key=$1',[POLICY_KEY, JSON.stringify({...policy, registrationOpen:false})])
      expect(await writeInvitePreference(volunteer,false)).toHaveProperty('message')
      expect(await writeInvitePreference(volunteer,true)).toHaveProperty('error')
      await q('update site_content set value=$2 where key=$1',[POLICY_KEY, JSON.stringify(policy)])
      await q('update volunteers set email_suppressed_at=now() where email=$1',[legacy])
      for (const address of [email,legacy]) {
        const plan = await planErasure(owner.id,address)
        expect(await applyErasure(owner.id,plan.receipt,address)).toMatchObject({volunteers:1})
      }
      expect(await isEmailSuppressed(email)).toBe(false)
      expect(await isEmailSuppressed(legacy)).toBe(true)
      expect(await previewImport(actor,source,revision)).toMatchObject({receipt:null})
      await q(`insert into volunteers(first_name,last_name,email,answers) values ('Taylor','Example',$1,$2)`,[email,JSON.stringify(importedInvitation(email,date,text))])
      const again = await register()
      const enabled = async () => invitationReceipt((await crewPerson(again.volunteerId))!.person).inviteOptIn
      expect(await enabled()).toBe(false)
      expect(await writeInvitePreference(again,true)).toHaveProperty('message')
      expect(await enabled()).toBe(true)
      expect(await isEmailSuppressed(legacy)).toBe(true)
    } finally {
      await q('delete from users where id=$1',[owner.id])
      await q('delete from volunteers where email in ($1,$2)',[email,legacy])
      await q('delete from site_content where key=$1',[POLICY_KEY])
      await q('delete from notification_mail_suppressions where recipient=$1',[legacy])
    }
  })
})
