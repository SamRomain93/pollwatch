import { randomUUID } from 'node:crypto'
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest'
import { Client, type Pool } from 'pg'

const request = vi.hoisted(() => ({ volunteerId: '', send: vi.fn() }))
vi.mock('@/lib/auth/dal', () => ({ requireVolunteer: async () => ({ volunteerId: request.volunteerId }) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/url', () => ({ siteUrl: async () => 'https://example.test' }))
vi.mock('@/lib/notify/email', () => ({ sendEmail: request.send }))

import * as actions from '@/app/polling-locations/actions'
import { claimSlot, releaseSlot } from '@/app/polling-locations/actions'
import { getShiftsForLocation, listLocations } from '@/lib/queries/locations'
import { readMatch } from '@/lib/command/query'
import { updateAttendance } from '@/lib/crew/crew-mutations'
import { assignVolunteer, releaseAssignment, searchVolunteersForShift } from '@/lib/admin/shifts'
import { designationRows } from '@/lib/policy/designation-data'
import { fillVacancies } from './fill'
import { notifyReplacements } from './notifications'
import { easternDateTimeToUtc, formatShiftRange } from '@/lib/time'
import { previewChange, commitChange } from '@/lib/scheduling/storage'
import type { Draft } from '@/lib/scheduling/planner'

const url = process.env.STAFFING_TEST_DATABASE_URL
const county = { kind: 'county' } as const
let client: Client
let election: string
let location: string
let people: string[] = []
const revisions = new Map<string, string>()

beforeAll(async () => {
  if (!url) return
  const target = new URL(url)
  if (!['postgresql:', 'postgres:'].includes(target.protocol) || target.hostname !== '127.0.0.1' || target.pathname !== '/pollwatch_staffing_qa' || target.search) {
    throw new Error('Refusing non-isolated staffing test database')
  }
  process.env.DATABASE_URL = url
  process.env.DATABASE_SSL = 'disable'
  client = new Client({ connectionString: url })
  await client.connect()
})

afterEach(async () => {
  if (!client || !election) return
  await client.query('delete from elections where id=$1', [election])
  await client.query('delete from locations where id=$1', [location])
  await client.query('delete from volunteers where id=any($1::uuid[])', [people])
  people = []
  revisions.clear()
})
afterAll(async () => {
  await client?.end()
  await (globalThis as { __pollwatcherPool?: Pool }).__pollwatcherPool?.end()
})

async function fixture(count: number, primary = 2, backup = 0) {
  const slug = `staffing-${randomUUID()}`
  election = (await client.query(`insert into elections (slug,name,kind,election_date,shift_signups_open) values ($1,'Staffing QA','municipal','2098-06-01',true) returning id`, [slug])).rows[0].id
  location = (await client.query(`insert into locations (kind,slug,name,street,city,state) values ('election_day',$1,'Test Hall','1 Test Street','Fixture City','XX') returning id`, [slug])).rows[0].id
  for (let i = 0; i < count; i++) {
    const person = (await client.query(`insert into volunteers (first_name,last_name,email,confirmed_eligibility) values ($1,'Test',$2,true) returning id`, [`Volunteer ${i}`, `${slug}-${i}@example.test`])).rows[0]
    people.push(person.id)
  }
  request.send.mockReset().mockResolvedValue({ ok: true })
  return makeShift('09:00', '12:00', primary, backup)
}

async function makeShift(start: string, end: string, primary: number, backup: number) {
  const { rows } = await client.query(`insert into shifts (election_id,location_id,shift_date,starts_at,ends_at,sort_order,primary_capacity,backup_capacity) values ($1,$2,'2098-06-01',$3,$4,0,$5,$6) returning id`, [election, location, `2098-06-01T${start}:00Z`, `2098-06-01T${end}:00Z`, primary, backup])
  const id: string = rows[0].id
  revisions.set(id, (await readMatch(election, id))!.revision)
  return id
}

function assign(shiftId: string, person: number, slot: 'primary' | 'backup' = 'primary') {
  return assignVolunteer(county, { shiftId, volunteerId: people[person], slot, revision: revisions.get(shiftId)! })
}

it.skipIf(!url)('queues one anonymous refresh for an active schedule or shared site, not a preview or inactive edit', async () => {
  await fixture(0, 1)
  const username = `owner-${randomUUID().slice(0, 8)}`
  const { rows: [owner] } = await client.query("insert into users(username,password_hash,role) values ($1,'unused','owner') returning id", [username])
  const ctx = {
    user: { userId: owner.id, username, role: 'owner', volunteerId: null, email: null, firstName: null, lastName: null },
    role: 'owner', can: () => true, scope: county,
  } as const
  const resize = (primaryCapacity: number): Draft => ({
    op: 'windows', electionId: election, kind: 'election_day', locationId: location,
    from: '2098-06-01', through: '2098-06-01', skipWeekends: false, holidays: [],
    mode: 'resize', primaryCapacity, backupCapacity: 0,
  })
  const site = (name: string): Draft => ({
    op: 'site', locationId: location, name, street: '11 Test Street', city: 'Test City', state: 'MA',
    postalCode: null, latitude: null, longitude: null, precincts: [],
  })
  const events = async () => (await client.query(`select * from integration_webhook_outbox where destination=repeat('d',64)`)).rows
  const apply = async (draft: Draft) => {
    const before = await events()
    const { receipt } = await previewChange(ctx, draft)
    expect(await events()).toEqual(before)
    await commitChange(ctx, draft, receipt, () => {})
  }
  try {
    await client.query(`insert into integration_webhook_capture(destination,enabled_until) values(repeat('d',64),now()+interval '10 minutes')`)
    await apply(resize(3))
    await apply(site('New Test Hall'))
    const rows = await events()
    expect(rows.map(r => r.kind)).toEqual(['election.changed', 'election.changed'])
    for (const value of [election, location, 'New Test Hall']) expect(JSON.stringify(rows)).not.toContain(value)
    await client.query('update elections set is_active=false where id=$1', [election])
    const inactive = await events()
    await apply(site('Changed Again'))
    await apply(resize(4))
    expect(await events()).toEqual(inactive)
  } finally {
    await client.query(`delete from integration_webhook_capture where destination=repeat('d',64)`)
    await client.query(`delete from integration_webhook_outbox where destination=repeat('d',64)`)
    await client.query('delete from users where id=$1', [owner.id])
  }
})

it.skipIf(!url)('rechecks conflicts across elections when previewing and applying a retime', async () => {
  const shift = await fixture(1, 1)
  expect(await assign(shift, 0)).toMatchObject({ ok: true })
  const username = `owner-${randomUUID().slice(0, 8)}`
  const { rows: [owner] } = await client.query("insert into users(username,password_hash,role) values ($1,'unused','owner') returning id", [username])
  const ctx = {
    user: { userId: owner.id, username, role: 'owner', volunteerId: null, email: null, firstName: null, lastName: null },
    role: 'owner', can: () => true, scope: county,
  } as const
  const day = '2098-06-01'
  const draft: Draft = {
    op: 'windows', electionId: election, kind: 'election_day', locationId: location, from: day, through: day,
    skipWeekends: false, holidays: [], mode: 'replace',
    windows: [{ start: '15:00', end: '17:00', primaryCapacity: 1, backupCapacity: 0 }],
  }
  const { rows: [other] } = await client.query(
    "insert into elections(slug,name,kind,election_date) values ($1,'Other','special',$2) returning id", [username, day],
  )
  try {
    const { receipt } = await previewChange(ctx, draft)
    await client.query(`with other as (
      insert into shifts(election_id,location_id,shift_date,starts_at,ends_at,sort_order)
      values ($1,$2,$3,$4,$5,0) returning id)
      insert into shift_assignments(shift_id,volunteer_id,slot) select id,$6,'primary' from other`,
    [other.id, location, day, easternDateTimeToUtc(day, '15:30'), easternDateTimeToUtc(day, '16:30'), people[0]])
    await expect(previewChange(ctx, draft)).rejects.toThrow(/double-book/)
    await expect(commitChange(ctx, draft, receipt, () => {})).rejects.toThrow(/preview/)
    const { rows } = await client.query('select starts_at from shifts where id=$1', [shift])
    expect(rows[0].starts_at).toEqual(new Date('2098-06-01T09:00Z'))
  } finally {
    await client.query('delete from elections where id=$1', [other.id])
    await client.query('delete from users where id=$1', [owner.id])
  }
})

it.skipIf(!url)('rechecks training and withdrawn availability for command placements', async () => {
  const shiftId = await fixture(1)
  const available = JSON.stringify(['2098-05-31', '2098-06-01'].map(date => ({ date, start: '00:00', end: '24:00' })))
  await client.query(`insert into volunteer_cycles(election_id,volunteer_id,approval,credential,trained_at,availability)
    values ($1,$2,'approved','issued',now(),$3)`, [election, people[0], available])
  const match = (await readMatch(election, shiftId))!
  expect(match.candidates.map(c => c.id)).toContain(people[0])
  const input = { shiftId, volunteerId: people[0], slot: 'primary' as const, revision: match.revision, command: true }
  await client.query(`update volunteer_cycles set availability='[]' where volunteer_id=$1`, [people[0]])
  expect(await assignVolunteer(county, input)).toMatchObject({ ok: false, reason: 'ineligible' })
  await client.query('update volunteer_cycles set availability=$1, trained_at=null where volunteer_id=$2', [available, people[0]])
  expect(await assignVolunteer(county, input)).toMatchObject({ ok: false, reason: 'ineligible' })
  await client.query('update volunteer_cycles set trained_at=now() where volunteer_id=$1', [people[0]])
  expect(await assignVolunteer(county, input)).toMatchObject({ ok: true })
})

it.skipIf(!url)('uses the current venue and time for a queued replacement notice', async () => {
  const shift = await fixture(1)
  const seat = await assign(shift, 0)
  if (!seat.ok) throw new Error('Expected seat')
  await client.query("update locations set name='New Hall' where id=$1", [location])
  const { rows: [next] } = await client.query("update shifts set ends_at=ends_at+interval '1 hour' where id=$1 returning starts_at, ends_at", [shift])
  await notifyReplacements([{ assignmentId: seat.assignmentId, volunteerId: people[0], name: 'Stale name',
    kind: 'promotion', slot: 'primary', emailSuppressed: false }])
  expect(request.send).toHaveBeenCalledTimes(1)
  const notice = request.send.mock.calls[0][0]
  expect(notice.text).toContain('New Hall')
  expect(notice.text).toContain(formatShiftRange(next.starts_at, next.ends_at))
  expect(notice.text).not.toContain('Stale name')
  expect(notice.to).toBe((await client.query('select email from volunteers where id=$1', [people[0]])).rows[0].email)
})

it.skipIf(!url)('does not book or queue a stale time or venue, even though the shift ID survived', async () => {
  const shift = await fixture(2, 1)
  const first = (await readMatch(election, shift))!
  request.volunteerId = people[0]
  await client.query("update shifts set ends_at = ends_at + interval '1 hour' where id=$1", [shift])
  expect(await claimSlot(shift, 'primary', first.revision)).toMatchObject({ ok: false, message: expect.stringContaining('changed') })
  const second = (await readMatch(election, shift))!
  await client.query("update locations set street='2 Test Street' where id=$1", [location])
  expect(await assignVolunteer(county, { shiftId: shift, volunteerId: people[0], slot: 'primary', revision: second.revision }))
    .toMatchObject({ ok: false, reason: 'changed' })
  const current = (await readMatch(election, shift))!
  expect(await claimSlot(shift, 'primary', current.revision)).toEqual({ ok: true })
  request.volunteerId = people[1]
  expect(await actions.joinWaitlist(shift, second.revision)).toMatchObject({ ok: false, message: expect.stringContaining('changed') })
  expect((await client.query('select id from waitlist where shift_id=$1', [shift])).rows).toEqual([])
  expect(await actions.joinWaitlist(shift, current.revision)).toEqual({ ok: true })
})

it.skipIf(!url)('rejects all stale booking paths after a move to a distinct site with identical display fields', async () => {
  const shift = await fixture(2, 1)
  const old = revisions.get(shift)!
  const { rows: [site] } = await client.query(`insert into locations(kind,slug,name,street,city,state)
    select kind,slug||'-other',name,street,city,state from locations where id=$1 returning id`, [location])
  try {
    await client.query('update shifts set location_id=$1 where id=$2', [site.id, shift])
    request.volunteerId = people[0]
    expect(await claimSlot(shift, 'primary', old)).toMatchObject({ok:false, message:expect.stringContaining('changed')})
    expect(await assign(shift, 0)).toMatchObject({ok:false,reason:'changed'})
    const current = (await readMatch(election, shift))!
    expect(await claimSlot(shift, 'primary', current.revision)).toEqual({ok:true})
    request.volunteerId = people[1]
    expect(await actions.joinWaitlist(shift,old)).toMatchObject({ok:false, message:expect.stringContaining('changed')})
    expect((await client.query('select id from waitlist where shift_id=$1', [shift])).rows).toEqual([])
  } finally {
    await client.query('update shifts set location_id=$1 where id=$2', [location, shift])
    await client.query('delete from locations where id=$1', [site.id])
  }
})

it.skipIf(!url)('does not reopen a no-show into a conflict, and can reopen after the conflict is removed', async () => {
  const first = await fixture(1, 1), second = await makeShift('10:00','13:00',1,0)
  const {rows:[admin]} = await client.query(`insert into users(username,password_hash,role) values('reopen-admin','unused','super') returning id`)
  const actor = {userId:admin.id,username:'reopen-admin',role:'super',volunteerId:null,email:null,firstName:null,lastName:null} as const
  try {
    await client.query(`insert into users(username,password_hash,role,volunteer_id) values('reopen-vol','unused','volunteer',$1)`, [people[0]])
    await client.query('update volunteers set email_confirmed_at=now() where id=$1', [people[0]])
    await client.query(`insert into volunteer_cycles(election_id,volunteer_id,approval,credential,trained_at) values($1,$2,'approved','issued',now())`, [election,people[0]])
    const {rows:[seat]} = await client.query(`insert into shift_assignments(shift_id,volunteer_id,slot,attendance) values($1,$2,'primary','no_show') returning id`, [first,people[0]])
    expect(await assign(second,0)).toMatchObject({ok:true})
    expect(await updateAttendance(actor,seat.id,election,'reopen')).toMatchObject({error:expect.stringContaining('overlapping')})
    expect((await client.query('select attendance from shift_assignments where id=$1',[seat.id])).rows[0].attendance).toBe('no_show')
    await client.query('delete from shift_assignments where shift_id=$1', [second])
    expect(await updateAttendance(actor,seat.id,election,'reopen')).toHaveProperty('message')
    expect((await client.query('select attendance from shift_assignments where id=$1',[seat.id])).rows[0].attendance).toBe('pending')
  } finally {
    await client.query('delete from users where id=$1',[admin.id])
  }
})

it.skipIf(!url)('blocks an imported contact from admin placement, self-claim, queue entry and automatic fill', async () => {
  const shift = await fixture(3, 1)
  await client.query('update volunteers set confirmed_eligibility=false where id=$1', [people[0]])
  request.volunteerId = people[0]
  expect(await assign(shift, 0)).toMatchObject({ ok: false, reason: 'ineligible' })
  expect(await claimSlot(shift, 'primary', revisions.get(shift)!)).toMatchObject({ ok: false, message: expect.stringContaining('not eligible') })
  const primary = await assign(shift, 1)
  if (!primary.ok) throw new Error('A confirmed volunteer without credential or address must be able to claim')
  expect(await actions.joinWaitlist(shift, revisions.get(shift)!)).toMatchObject({ ok: false, message: expect.stringContaining('not eligible') })
  await client.query('insert into waitlist (shift_id,volunteer_id) values ($1,$2)', [shift, people[0]])
  request.volunteerId = people[2]
  expect(await actions.joinWaitlist(shift, revisions.get(shift)!)).toEqual({ ok: true })
  expect(await releaseAssignment(county, primary.assignmentId)).toMatchObject({ ok: true })
  expect((await client.query('select volunteer_id from shift_assignments where shift_id=$1', [shift])).rows).toEqual([{ volunteer_id: people[2] }])
})

it.skipIf(!url)('designates only eligible active assignments, with an optional backup role', async () => {
  const shift = await fixture(6, 5, 1)
  for (let i = 0; i < 5; i++) expect(await assign(shift, i)).toMatchObject({ ok: true })
  expect(await assign(shift, 5, 'backup')).toMatchObject({ ok: true })
  await client.query('update volunteers set confirmed_eligibility=false where id=$1', [people[1]])
  await client.query("update shift_assignments set attendance='no_show' where shift_id=$1 and volunteer_id=$2", [shift, people[2]])
  await client.query("insert into volunteer_cycles (election_id,volunteer_id,approval,credential) values ($1,$2,'declined','pending'),($1,$3,'approved','revoked')", [election, people[3], people[4]])
  expect(await designationRows(election, false, ['firstName', 'slot'])).toEqual([{ firstName: 'Volunteer 0', slot: 'primary' }])
  expect(await designationRows(election, true, ['firstName', 'slot'])).toEqual(expect.arrayContaining([
    { firstName: 'Volunteer 0', slot: 'primary' }, { firstName: 'Volunteer 5', slot: 'backup' },
  ]))
  expect(await designationRows(election, true, ['firstName'])).toHaveLength(2)
})

it.skipIf(!url)('suggests only in-scope volunteers eligible and unbooked for the selected shift', async () => {
  const shift = await fixture(5, 2, 1)
  const overlap = await makeShift('10:00', '14:00', 1, 0)
  expect(await assign(overlap, 1)).toMatchObject({ ok: true })
  await client.query('update volunteers set confirmed_eligibility=false where id=$1', [people[2]])
  await client.query("insert into volunteer_cycles (election_id,volunteer_id,approval,credential) values ($1,$2,'declined','pending'),($1,$3,'approved','revoked')", [election, people[3], people[4]])
  expect((await searchVolunteersForShift(county, shift, 'Volunteer')).map((row) => row.id)).toEqual([people[0]])
  expect(await searchVolunteersForShift({ kind: 'regions', cities: [], precincts: [], locationIds: [] }, shift, 'Volunteer')).toEqual([])
})

it.skipIf(!url)('caps simultaneous volunteer and admin claims at the configured number and rejects overlapping shifts', async () => {
  const shift = await fixture(5)
  request.volunteerId = people[0]
  const results = await Promise.all([claimSlot(shift, 'primary', revisions.get(shift)!), ...[1, 2, 3, 4].map((i) => assign(shift, i))])
  expect(results.filter((r) => r.ok)).toHaveLength(2)
  const held = (await client.query('select volunteer_id from shift_assignments where shift_id=$1', [shift])).rows
  expect(held).toHaveLength(2)
  const other = await makeShift('10:00', '13:00', 2, 0)
  const holder = people.indexOf(held[0].volunteer_id)
  expect(await assign(other, holder)).toMatchObject({ ok: false, reason: 'overlap' })
  const adjacent = await makeShift('12:00', '13:00', 2, 0)
  expect(await assign(adjacent, holder)).toMatchObject({ ok: true })
})

it.skipIf(!url)('keeps admin assignment scoped to both the site and volunteer', async () => {
  const shift = await fixture(2)
  const captain = { kind: 'regions', cities: [], precincts: [], locationIds: [location] } as const
  expect(await assignVolunteer(captain, { shiftId: shift, volunteerId: people[0], slot: 'primary', revision: revisions.get(shift)! })).toMatchObject({ ok: false, reason: 'denied' })
  const result = await assign(shift, 0)
  expect(result.ok).toBe(true)
  if (!result.ok) return
  expect(await releaseAssignment({ ...captain, locationIds: [] }, result.assignmentId)).toMatchObject({ ok: false, reason: 'denied' })
  request.volunteerId = people[1]
  expect(await releaseSlot(result.assignmentId)).toMatchObject({ ok: false })
  expect(await releaseAssignment(captain, result.assignmentId)).toMatchObject({ ok: true })
})

it.skipIf(!url)('promotes the oldest eligible backup and then assigns the oldest queued volunteer to the vacated backup seat', async () => {
  const shift = await fixture(7, 2, 2)
  const first = await assign(shift, 0)
  expect(first.ok).toBe(true)
  if (!first.ok) return
  await assign(shift, 1)
  await assign(shift, 2, 'backup')
  await assign(shift, 3, 'backup')
  // Backup #2 and the oldest waitlist entry both became ineligible.
  await client.query("insert into volunteer_cycles (election_id,volunteer_id,approval,credential) values ($1,$2,'pending','revoked'),($1,$3,'declined','pending')", [election, people[2], people[4]])
  await client.query("insert into waitlist (shift_id,volunteer_id,created_at) values ($1,$2,now()-interval '3 hours'),($1,$3,now()-interval '2 hours'),($1,$4,now()-interval '1 hour')", [shift, people[4], people[5], people[6]])
  request.volunteerId = people[0]
  const releases = await Promise.all([releaseSlot(first.assignmentId), releaseSlot(first.assignmentId)])
  expect(releases.filter((r) => r.ok)).toHaveLength(1)
  const held = (await client.query('select volunteer_id,slot from shift_assignments where shift_id=$1', [shift])).rows
  expect(held).toEqual(expect.arrayContaining([
    { volunteer_id: people[3], slot: 'primary' }, { volunteer_id: people[5], slot: 'backup' },
  ]))
  expect(held).toHaveLength(4)
  const recipients = (await client.query('select email from volunteers where id=any($1::uuid[]) order by email', [[people[3], people[5]]])).rows.map((r) => r.email)
  expect(request.send.mock.calls.map(([m]) => m.to).sort()).toEqual(recipients)
  expect((await client.query('select volunteer_id from waitlist where shift_id=$1 order by created_at', [shift])).rows.map((r) => r.volunteer_id)).toEqual([people[4], people[6]])
  expect((await client.query('select slot from cancellations where election_id=$1 and volunteer_id=$2', [election, people[0]])).rows).toEqual([{ slot: 'primary' }])
})

it.skipIf(!url)('joins and leaves only the signed-in volunteer’s waitlist entry without claiming or mailing them', async () => {
  const shift = await fixture(3, 1)
  await assign(shift, 0)
  request.volunteerId = people[1]
  expect(await actions.joinWaitlist(shift, revisions.get(shift)!)).toMatchObject({ ok: true })
  expect(await actions.joinWaitlist(shift, revisions.get(shift)!)).toMatchObject({ ok: true })
  request.volunteerId = people[2]
  expect(await actions.leaveWaitlist(shift)).toMatchObject({ ok: true })
  expect((await client.query('select volunteer_id from waitlist where shift_id=$1', [shift])).rows).toEqual([{ volunteer_id: people[1] }])
  expect(request.send).not.toHaveBeenCalled()
  request.volunteerId = people[1]
  await client.query('update elections set shift_signups_open=false where id=$1', [election])
  expect(await actions.leaveWaitlist(shift)).toMatchObject({ ok: true })
  expect(await actions.joinWaitlist(shift, revisions.get(shift)!)).toMatchObject({ ok: false })
  expect((await client.query('select volunteer_id from waitlist where shift_id=$1', [shift])).rows).toEqual([])
})

it.skipIf(!url)('reports real capacities, excludes no-shows and reveals only permitted assignment identities', async () => {
  const shift = await fixture(4, 3, 0)
  for (let i = 0; i < 3; i++) await assign(shift, i)
  await client.query("update shift_assignments set attendance='no_show' where shift_id=$1 and volunteer_id=$2", [shift, people[2]])
  await makeShift('12:00', '15:00', 3, 0)
  expect(await listLocations('election_day', election)).toMatchObject([{ filledSlots: 2, totalSlots: 6 }])
  const own = await getShiftsForLocation(location, election, people[0])
  expect(own[0].slots).toMatchObject([{ slot: 'primary', capacity: 3, filled: 2 }])
  expect(own[0].slots[0].assignments).toMatchObject([{ isMe: true, name: 'Volunteer 0 Test' }])
  const admin = await getShiftsForLocation(location, election, null, true)
  expect(admin[0].slots[0].assignments.map((a) => a.name)).toEqual(['Volunteer 0 Test', 'Volunteer 1 Test'])
})

it.skipIf(!url)('handles concurrent no-show fills during a shift without erasing history or admitting an overlapping waitlister', async () => {
  const shift = await fixture(4, 1, 1)
  await assign(shift, 0)
  await assign(shift, 1, 'backup')
  for (const person of people.slice(2)) {
    request.volunteerId = person
    expect(await actions.joinWaitlist(shift, revisions.get(shift)!)).toMatchObject({ ok: true })
  }
  const overlap = await makeShift('10:00', '13:00', 1, 0)
  await assign(overlap, 2)
  await client.query("update shifts set starts_at=now()-interval '1 hour', ends_at=now()+interval '2 hours' where id=any($1::uuid[])", [[shift]])
  await client.query("update shifts set starts_at=now()-interval '30 minutes', ends_at=now()+interval '3 hours' where id=$1", [overlap])
  const [historical] = (await client.query("update shift_assignments set attendance='no_show' where shift_id=$1 and volunteer_id=$2 returning id", [shift, people[0]])).rows
  expect((await Promise.all([fillVacancies(shift), fillVacancies(shift)])).flat().map((change) => change.volunteerId)).toEqual([people[1], people[3]])
  expect(await fillVacancies(shift)).toEqual([])
  expect(request.send).toHaveBeenCalledTimes(2)
  expect(await releaseAssignment(county, historical.id)).toMatchObject({ ok: false, reason: 'denied' })
  expect((await client.query('select attendance from shift_assignments where id=$1', [historical.id])).rows).toEqual([{ attendance: 'no_show' }])
  expect((await getShiftsForLocation(location, election, people[2]))[0]).toMatchObject({ onWaitlist: true, started: true })
})

it.skipIf(!url)('promotes a backup after enrollment closes but does not admit a waitlister or accept a new claim', async () => {
  const shift = await fixture(3, 1, 1)
  const first = await assign(shift, 0)
  if (!first.ok) throw new Error('Could not seed primary')
  await assign(shift, 1, 'backup')
  request.volunteerId = people[2]
  expect(await actions.joinWaitlist(shift, revisions.get(shift)!)).toEqual({ ok: true })
  await client.query('update elections set shift_signups_open=false where id=$1', [election])
  expect(await assign(shift, 2, 'backup')).toMatchObject({ ok: false, reason: 'closed' })
  expect(await releaseAssignment(county, first.assignmentId)).toMatchObject({ ok: true, promoted: { volunteerId: people[1] } })
  expect((await client.query('select volunteer_id,slot from shift_assignments where shift_id=$1', [shift])).rows).toEqual([{ volunteer_id: people[1], slot: 'primary' }])
  expect(request.send).toHaveBeenCalledTimes(1)
})

it.skipIf(!url)('does not allow a new claim to jump an existing FIFO queue after capacity grows', async () => {
  const shift = await fixture(4, 1)
  await assign(shift, 0)
  for (const person of people.slice(1, 3)) {
    request.volunteerId = person
    expect(await actions.joinWaitlist(shift, revisions.get(shift)!)).toEqual({ ok: true })
  }
  await client.query('update shifts set primary_capacity=2 where id=$1', [shift])
  expect(await assign(shift, 3)).toMatchObject({ ok: false, reason: 'taken' })
  expect((await client.query('select volunteer_id from shift_assignments where shift_id=$1 order by created_at', [shift])).rows.map((row) => row.volunteer_id)).toEqual(people.slice(0, 2))
  expect(request.send).toHaveBeenCalledTimes(1)
})

it.skipIf(!url)('rolls a scoped admin release and the cancellation back if replacement fails', async () => {
  const shift = await fixture(2, 1)
  const first = await assign(shift, 0)
  if (!first.ok) throw new Error('Could not seed primary')
  request.volunteerId = people[1]
  expect(await actions.joinWaitlist(shift, revisions.get(shift)!)).toEqual({ ok: true })
  await client.query(`
    create function reject_staffing_qa_insert() returns trigger language plpgsql as $$
      begin raise exception 'fixture insert rejected'; end
    $$;
    create trigger reject_staffing_qa before insert on shift_assignments
      for each row execute function reject_staffing_qa_insert();
  `)
  try {
    await expect(releaseAssignment(county, first.assignmentId)).rejects.toThrow()
    expect((await client.query('select id from shift_assignments where shift_id=$1', [shift])).rows).toEqual([{ id: first.assignmentId }])
    expect((await client.query('select id from cancellations where election_id=$1', [election])).rows).toEqual([])
    expect((await client.query('select volunteer_id from waitlist where shift_id=$1', [shift])).rows).toEqual([{ volunteer_id: people[1] }])
    expect(request.send).not.toHaveBeenCalled()
  } finally {
    await client.query('drop trigger reject_staffing_qa on shift_assignments; drop function reject_staffing_qa_insert()')
  }
  expect(await releaseAssignment(county, first.assignmentId)).toMatchObject({ ok: true, promoted: null })
  expect((await client.query('select volunteer_id from shift_assignments where shift_id=$1', [shift])).rows).toEqual([{ volunteer_id: people[1] }])
  expect(request.send).toHaveBeenCalledTimes(1)
})
