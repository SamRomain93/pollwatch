import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { Client } from 'pg'
import { randomUUID } from 'node:crypto'
import { createDraft, POLICY_CHANGED } from '@/lib/policy/model'
import { POLICY_KEY } from '@/lib/policy'

const request = vi.hoisted(() => ({ ip: '127.0.0.99' }))
vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'x-real-ip': request.ip }) }))
import { joinInterestList } from '@/app/interest/actions'
import { INTEREST_CONSENT } from '@/lib/interest'

const enabled = Boolean(process.env.INTEREST_TEST_DATABASE_URL)
let client: Client
const revision = randomUUID()
let installed = false
beforeAll(async () => {
  if (!enabled) return
  const url = new URL(process.env.INTEREST_TEST_DATABASE_URL!)
  if (
    !['localhost', '127.0.0.1'].includes(url.hostname) ||
    url.pathname !== '/pollwatch_interest_qa' ||
    url.search ||
    !['postgresql:', 'postgres:'].includes(url.protocol)
  )
    throw new Error('Refusing non-isolated interest test database')
  process.env.DATABASE_URL = url.toString()
  process.env.DATABASE_SSL = 'disable'
  client = new Client({ connectionString: url.toString() })
  await client.connect()
  const policy = {
    ...createDraft(),
    reviewed: true,
    interestOpen: true,
    jurisdiction: 'Practice',
    contactEmail: 'office@example.test',
    privacyNotice: 'Interest list storage only.',
    terms: 'Practice conditions.',
    revision,
  }
  const insert = await client.query(
    'insert into site_content(key,value) values($1,$2) on conflict do nothing',
    [POLICY_KEY, JSON.stringify(policy)],
  )
  installed = insert.rowCount === 1
  if (!installed) throw Error('Test database must not have a policy.')
})
afterAll(async () => {
  if (!installed) return client?.end()
  await client.query(`delete from site_content where key=$1 and value::jsonb->>'revision'=$2`, [
    POLICY_KEY,
    revision,
  ])
  await client.query(
    "delete from poll_watcher_interests where email='native-interest@example.test'",
  )
  await client.query(
    "delete from auth_attempts where kind='interest' and identifier='native-interest@example.test'",
  )
  await client.end()
})
it.skipIf(!enabled)('erases a valid long interest address and prunes old attempts on intake', async () => {
  const { applyErasure, planErasure } = await import('@/lib/admin/retention')
  const email = 'long@' + ('a'.repeat(50) + '.').repeat(4) + 'example.test'
  const { rows: [owner] } = await client.query(`insert into users(username,password_hash,role) values('interest-drill','unused','owner') returning id`)
  try {
    await client.query(`insert into auth_attempts(kind,identifier,ip_hash,created_at) values ('interest','unused@example.test','fake',now()-interval '2 hours')`)
    const form = new FormData()
    Object.entries({firstName:'Long', lastName:'Example', email, consent:'on', website:'', policyRevision:revision}).forEach(([k,v]) => form.set(k,v))
    expect(await joinInterestList({status:'idle'}, form)).toEqual({status:'saved'})
    const plan = await planErasure(owner.id, email)
    expect(await applyErasure(owner.id, plan.receipt, email)).toMatchObject({interests:1})
    expect((await client.query('select 1 from poll_watcher_interests where email=$1',[email])).rowCount).toBe(0)
    expect((await client.query(`select 1 from auth_attempts where kind='interest' and identifier in ($1,'unused@example.test')`,[email])).rowCount).toBe(0)
  } finally {
    await client.query('delete from users where id=$1',[owner.id])
    await client.query('delete from poll_watcher_interests where email=$1',[email])
    await client.query(`delete from auth_attempts where kind='interest' and identifier in ($1,'unused@example.test')`,[email])
  }
})
it.skipIf(!enabled)('never stores an interest form from an obsolete policy', async () => {
  const stale = new FormData()
  Object.entries({
    firstName: 'Stale',
    lastName: 'Probe',
    email: 'stale@example.test',
    consent: 'on',
    website: '',
    policyRevision: randomUUID(),
  }).forEach(([k, v]) => stale.set(k, v))
  expect((await joinInterestList({ status: 'idle' }, stale)).errors?._form).toBe(POLICY_CHANGED)
  expect(
    (await client.query("select 1 from poll_watcher_interests where email='stale@example.test'"))
      .rowCount,
  ).toBe(0)
})
it.skipIf(!enabled)(
  'executes actual action and durable limiter against isolated PostgreSQL without changing historical tables',
  async () => {
    const counts = async () =>
      (
        await client.query(
          'select (select count(*) from volunteers) as volunteers, (select count(*) from users) as users, (select count(*) from auth_tokens) as tokens, (select count(*) from shift_assignments) as assignments',
        )
      ).rows[0]
    const before = await counts()
    const form = new FormData()
    form.set('policyRevision', revision)
    Object.entries({
      firstName: 'Native',
      lastName: 'Probe',
      email: 'Native-Interest@EXAMPLE.test ',
      consent: 'on',
      website: '',
    }).forEach(([k, v]) => form.set(k, v))
    expect(await joinInterestList({ status: 'idle' }, form)).toEqual({ status: 'saved' })
    form.set('firstName', 'Overwrite attempt')
    expect(await joinInterestList({ status: 'idle' }, form)).toEqual({ status: 'saved' })
    const saved = (
      await client.query(
        "select * from poll_watcher_interests where email='native-interest@example.test'",
      )
    ).rows
    expect(saved).toHaveLength(1)
    expect(saved[0].first_name).toBe('Native')
    expect(saved[0].consent_text).toBe(INTEREST_CONSENT)
    expect(saved[0].created_at).toBeInstanceOf(Date)
    expect(await counts()).toEqual(before)
    // Both successful saves consumed limiter budget. Three more then capped.
    for (let i = 0; i < 3; i++)
      expect((await joinInterestList({ status: 'idle' }, form)).status).toBe('saved')
    expect((await joinInterestList({ status: 'idle' }, form)).errors?._form).toContain('Too many')
    expect(
      (
        await client.query(
          "select count(*)::int as n from auth_attempts where kind='interest' and identifier='native-interest@example.test'",
        )
      ).rows[0].n,
    ).toBe(5)
  },
)
it.skipIf(!enabled)(
  'atomically caps concurrent interest submissions from the same identity',
  async () => {
    const email = 'native-concurrent@example.test'
    const form = new FormData()
    form.set('policyRevision', revision)
    Object.entries({
      firstName: 'Concurrent',
      lastName: 'Probe',
      email,
      consent: 'on',
      website: '',
    }).forEach(([k, v]) => form.set(k, v))
    try {
      const results = await Promise.all(
        Array.from({ length: 12 }, () => joinInterestList({ status: 'idle' }, form)),
      )
      expect(results.filter((r) => r.status === 'saved')).toHaveLength(5)
      expect(results.filter((r) => r.errors?._form?.includes('Too many'))).toHaveLength(7)
      expect(
        (
          await client.query(
            "select count(*)::int n from auth_attempts where kind='interest' and identifier=$1",
            [email],
          )
        ).rows[0].n,
      ).toBe(5)
    } finally {
      await client.query('delete from poll_watcher_interests where email=$1', [email])
      await client.query("delete from auth_attempts where kind='interest' and identifier=$1", [
        email,
      ])
    }
  },
)
it.skipIf(!enabled)(
  'caps one IP across concurrent different emails and isolates other IPs',
  async () => {
    request.ip = '127.0.0.98'
    const emails = Array.from({ length: 36 }, (_, i) => `native-ip-budget-${i}@example.test`)
    const submit = (email: string) => {
      const form = new FormData()
      form.set('policyRevision', revision)
      Object.entries({
        firstName: 'IP',
        lastName: 'Probe',
        email,
        consent: 'on',
        website: '',
      }).forEach(([k, v]) => form.set(k, v))
      return joinInterestList({ status: 'idle' }, form)
    }
    try {
      const results = await Promise.all(emails.slice(0, 35).map(submit))
      expect(results.filter((r) => r.status === 'saved')).toHaveLength(30)
      expect(results.filter((r) => r.errors?._form?.includes('Too many'))).toHaveLength(5)
      request.ip = '127.0.0.97'
      expect((await submit(emails[35])).status).toBe('saved')
      const attempts = await client.query(
        "select count(*)::int n from auth_attempts where kind='interest' and identifier=any($1::text[])",
        [emails],
      )
      expect(attempts.rows[0].n).toBe(31)
    } finally {
      request.ip = '127.0.0.99'
      await client.query('delete from poll_watcher_interests where email=any($1::text[])', [emails])
      await client.query(
        "delete from auth_attempts where kind='interest' and identifier=any($1::text[])",
        [emails],
      )
    }
  },
)
it.skipIf(!enabled)(
  'fails closed on an unreadable budget even when attempt insertion remains possible',
  async () => {
    const email = 'native-budget-failure@example.test'
    const form = new FormData()
    form.set('policyRevision', revision)
    Object.entries({
      firstName: 'Failure',
      lastName: 'Probe',
      email,
      consent: 'on',
      website: '',
    }).forEach(([k, v]) => form.set(k, v))
    await client.query(
      'alter table auth_attempts rename column created_at to temporary_qa_created_at',
    )
    try {
      expect((await joinInterestList({ status: 'idle' }, form)).status).toBe('error')
      expect(
        (
          await client.query('select count(*)::int n from poll_watcher_interests where email=$1', [
            email,
          ])
        ).rows[0].n,
      ).toBe(0)
      expect(
        (
          await client.query(
            "select count(*)::int n from auth_attempts where kind='interest' and identifier=$1",
            [email],
          )
        ).rows[0].n,
      ).toBe(0)
    } finally {
      await client.query(
        'alter table auth_attempts rename column temporary_qa_created_at to created_at',
      )
      await client.query('delete from poll_watcher_interests where email=$1', [email])
      await client.query("delete from auth_attempts where kind='interest' and identifier=$1", [
        email,
      ])
    }
  },
)
it.skipIf(!enabled)('denies browser roles direct reads and writes with RLS enabled', async () => {
  expect(
    (
      await client.query(
        "select relrowsecurity from pg_class where oid='poll_watcher_interests'::regclass",
      )
    ).rows[0].relrowsecurity,
  ).toBe(true)
  for (const role of ['anon', 'authenticated']) {
    await client.query('begin')
    try {
      await client.query('set local role ' + role)
      await expect(client.query('select * from poll_watcher_interests')).rejects.toMatchObject({
        code: '42501',
      })
    } finally {
      await client.query('rollback')
    }
    await client.query('begin')
    try {
      await client.query('set local role ' + role)
      await expect(
        client.query(
          "insert into poll_watcher_interests(first_name,last_name,email,consent_text) values ('Denied','Probe','denied@example.test','not consent')",
        ),
      ).rejects.toMatchObject({ code: '42501' })
    } finally {
      await client.query('rollback')
    }
  }
})
