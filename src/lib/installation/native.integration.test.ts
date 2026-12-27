import { createHash, randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { verifyPassword } from '@/lib/auth/password'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { Client } from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { initializeSchema, readJournal, readSchemaStatus, type DatabaseClient } from './migrations'
import { claimFirstOwner } from './owner'

const run = process.env.PW_DRILL_DIR
const connections: Client[] = []
let target: URL
const connect = async (database: string) => {
  const url = new URL(target)
  url.pathname = '/' + database
  const client = new Client({ connectionString: url.href, ssl: false })
  await client.connect()
  connections.push(client)
  if (
    !run ||
    realpathSync((await client.query('show data_directory')).rows[0].data_directory) !==
      realpathSync(run)
  )
    throw Error('Unexpected cluster')
  return client
}
const adapter = (c: Client): DatabaseClient => ({
  async query<T>(sql: string, args?: unknown[]) {
    return { rows: (await c.query(sql, args)).rows as T[] }
  },
})
const owner = () => ({
  username: 'owner-' + randomUUID().slice(0, 10),
  password: randomUUID(),
  email: null,
  profile: { name: 'Example Helpers', jurisdiction: 'Example County', state: 'ZZ', email: 'help@example.test' },
})
describe.skipIf(!run)('first-run bootstrap in the disposable release drill', () => {
  beforeAll(async () => {
    target = new URL(process.env.DATABASE_URL!)
    if (
      !run ||
      target.hostname !== '127.0.0.1' ||
      target.pathname !== '/pollwatch_interest_qa' ||
      target.protocol !== 'postgresql:' ||
      !target.port ||
      target.search
    )
      throw Error('Use db:drill -- --tests')
    const db = await connect('pollwatch_interest_qa')
    await db.query('create database pollwatch_bootstrap_qa')
    await db.query('create database pollwatch_recovery_qa')
    await db.query('create database pollwatch_legacy_qa')
    await db.query('create database pollwatch_foreign_qa')
    await db.query('create database pollwatch_patch_qa')
  })
  afterAll(async () => {
    await Promise.all(connections.map((c) => c.end()))
  })
  it('upgrades a restored predecessor through the startup runner, retaining its closed roster', async () => {
    const client = await connect('pollwatch_predecessor_qa')
    const db = adapter(client), journal = readJournal()
    const read = async () => (await client.query(`select a.id, v.email, e.shift_signups_open from shift_assignments a
      join shifts s on s.id=a.shift_id join elections e on e.id=s.election_id join volunteers v on v.id=a.volunteer_id`)).rows
    const before = await read()
    expect(before).toEqual([{ id: expect.any(String), email: 'upgrade@example.test', shift_signups_open: false }])
    expect(await initializeSchema(db, journal, false)).toMatchObject({ kind: 'upgrade-required', applied: 19 })
    expect(await initializeSchema(db, journal, true)).toMatchObject({ kind: 'ready', applied: journal.length })
    expect((await claimFirstOwner(db, journal, owner())).kind).toBe('closed')
    expect(await read()).toEqual(before)
  })
  it('requires permission to upgrade 0.2.0 and backfills legacy blocks independently of invitation withdrawals', async () => {
    const c = await connect('pollwatch_patch_qa')
    const db = adapter(c), journal = readJournal()
    const fingerprint = createHash('sha256')
    const index = JSON.parse(readFileSync('drizzle/meta/_journal.json', 'utf8'))
    const prior = '.qa/predecessor-init.sql'
    const archived = existsSync(prior)
    const predecessor = journal.slice(0, 23)
    for (const entry of index.entries.slice(0, 23)) {
      const bytes = readFileSync(archived && entry.idx === 0 ? prior : `drizzle/${entry.tag}.sql`)
      fingerprint.update(JSON.stringify(entry)).update(bytes)
      if (entry.idx === 0) predecessor[0] = {
        ...predecessor[0], hash: createHash('sha256').update(bytes).digest('hex'),
        statements: bytes.toString('utf8').split('--> statement-breakpoint').map(s => s.trim()).filter(Boolean),
      }
    }
    expect(fingerprint.digest('hex')).toBe(archived
      ? '746bb5e4b644f897dbd415081fd5808a34a07a968b910a03685370c11938b6f5'
      : 'c46ed09c3adc1841dcef4b5f72e69e85dd71d1322ec6fea0887d0a0ca19e43e5')
    expect(await initializeSchema(db, predecessor, false)).toMatchObject({kind:'ready',applied:23})
    await c.query(`insert into volunteers(first_name,last_name,email,email_suppressed_at,answers) values
      ('Legacy','Example','Legacy@Example.test',now(),'{}'),
      ('Invite','Example','Invite@Example.test',null,'{"crewEmailInviteOptedOutAt":"2026-01-01T00:00:00Z"}')`)
    expect(await initializeSchema(db,journal,false)).toMatchObject({kind:'upgrade-required',applied:23})
    expect(await initializeSchema(db,journal,true)).toMatchObject({kind:'ready',applied:journal.length})
    expect(await initializeSchema(db,journal,false)).toMatchObject({kind:'ready',applied:journal.length})
    expect((await c.query('select hash from drizzle.__drizzle_migrations order by created_at limit 1')).rows[0].hash).toBe(predecessor[0].hash)
    expect((await c.query('select recipient,reason from notification_mail_suppressions')).rows).toEqual([{recipient:'legacy@example.test',reason:'legacy'}])
    expect((await c.query('select recipient from notification_invite_stops')).rows).toEqual([{recipient:'invite@example.test'}])
    expect((await c.query(`select relrowsecurity from pg_class where oid='public.notification_invite_stops'::regclass`)).rows[0].relrowsecurity).toBe(true)
  })
  it('recovers an active administrator offline without changing role, bypassing MFA or preserving old sessions', async () => {
    const c = await connect('pollwatch_recovery_qa')
    const journal = readJournal(), account = owner()
    await initializeSchema(adapter(c), journal, false)
    expect((await claimFirstOwner(adapter(c), journal, account)).kind).toBe('created')
    await c.query(`insert into admin_mfa_factors(user_id,encrypted_seed,last_step) select id,'fixture',0 from users`)
    await c.query(`insert into admin_mfa_recovery_codes(user_id,code_hash) select id,'fixture' from users`)
    await c.query(`insert into sessions(user_id,token_hash,expires_at) select id,'fixture',now()+interval '1 hour' from users`)
    await c.query(`insert into auth_tokens(user_id,token_hash,purpose,expires_at) select id,'fixture','password_reset',now()+interval '1 hour' from users`)
    const url = new URL(target)
    url.pathname = '/pollwatch_recovery_qa'
    const password = randomUUID()
    const recover = (username: string) => spawnSync(process.execPath,
      ['--import', 'tsx', 'scripts/recover-admin.ts', '--username', username], {
        env: { ...process.env, DATABASE_URL: url.href, DATABASE_SSL: 'disable', ADMIN_PASSWORD: password }, encoding: 'utf8',
      })
    expect(recover('absent-user').status).toBe(1)
    const result = recover(account.username)
    expect(result.status).toBe(0)
    expect((result.stdout + result.stderr).includes(password)).toBe(false)
    const { rows } = await c.query('select role, password_hash from users')
    expect(rows.map(r => r.role)).toEqual(['owner'])
    expect(await verifyPassword(password, rows[0].password_hash)).toBe(true)
    expect((await c.query(`select last_step::int, encrypted_seed, code_hash from admin_mfa_factors
      join admin_mfa_recovery_codes using (user_id)`)).rows).toEqual([{ last_step: 0, encrypted_seed: 'fixture', code_hash: 'fixture' }])
    expect((await c.query('select 1 from sessions union all select 1 from auth_tokens')).rows).toHaveLength(0)
  }, 20000)
  it('serializes two cold starts and two first owners and never reopens', async () => {
    const journal = readJournal()
    const clients = await Promise.all([
      connect('pollwatch_bootstrap_qa'),
      connect('pollwatch_bootstrap_qa'),
    ])
    const installs = await Promise.all(
      clients.map((c) => initializeSchema(adapter(c), journal, false)),
    )
    for (const result of installs)
      expect(result).toMatchObject({ kind: 'ready', applied: journal.length, bootstrap: 'pending' })
    const claims = await Promise.all(
      clients.map((c) => claimFirstOwner(adapter(c), journal, owner())),
    )
    expect(claims.map((r) => r.kind).sort()).toEqual(['closed', 'created'])
    expect((await clients[0].query('select role from users')).rows).toEqual([{ role: 'owner' }])
    expect(await readSchemaStatus(adapter(clients[0]), journal)).toMatchObject({
      kind: 'ready',
      bootstrap: 'complete',
    })
    expect((await claimFirstOwner(adapter(clients[1]), journal, owner())).kind).toBe('closed')
  }, 20000)
  it('requires opt-in on matching legacy databases and never permits an installer takeover', async () => {
    const client = await connect('pollwatch_legacy_qa'),
      db = adapter(client),
      journal = readJournal()
    expect((await initializeSchema(db, journal.slice(0, 19), false)).kind).toBe('ready')
    await client.query('drop table drizzle.pollwatcher_installation')
    expect(await initializeSchema(db, journal, false)).toMatchObject({
      kind: 'upgrade-required',
      applied: 19,
    })
    expect(await initializeSchema(db, journal, true)).toMatchObject({
      kind: 'ready',
      bootstrap: 'complete',
    })
    expect((await claimFirstOwner(db, journal, owner())).kind).toBe('closed')
    await client.query("update drizzle.__drizzle_migrations set hash='changed' where id=1")
    expect((await initializeSchema(db, journal, true)).kind).toBe('blocked')
  }, 15000)
  it('refuses an unrelated nonempty database even with upgrade enabled', async () => {
    const client = await connect('pollwatch_foreign_qa')
    await client.query('create table occupied(id integer)')
    expect((await initializeSchema(adapter(client), readJournal(), true)).kind).toBe('blocked')
    expect((await client.query("select to_regclass('public.users') as users")).rows).toEqual([
      { users: null },
    ])
  })
})
