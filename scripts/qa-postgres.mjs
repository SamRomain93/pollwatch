// A full round-trip on fictional data. No parameter can point at an existing server or dump.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import pg from 'pg'
import { mkdirSync } from 'node:fs'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'

const options = process.argv.slice(2)
if (
  options.some((x) => x !== '--tests') ||
  readdirSync('.').some((x) => /^\.env(?:\.|$)/.test(x) && x !== '.env.example')
) {
  throw new Error('Use a clean checkout without environment files. Supported flag: --tests.')
}
const user = 'postgres',
  host = '127.0.0.1',
  database = 'pollwatch_interest_qa'
const password = randomBytes(32).toString('hex')
const portPicker = createServer().listen(0, host)
await once(portPicker, 'listening')
const port = portPicker.address().port
portPicker.close()
await once(portPicker, 'close')
const dir = realpathSync(mkdtempSync(join(tmpdir(), 'pw-')))
const data = join(dir, 'db'),
  pw = join(dir, 'init'),
  archive = join(dir, 'snapshot.dump')
const env = {
  HOME: dir,
  TMPDIR: dir,
  PATH: process.env.PATH,
  LANG: 'C',
  PGUSER: user,
  PGPASSWORD: password,
  PGPORT: String(port),
  PGHOST: host,
  PGSSLMODE: 'disable',
  PGDATABASE: database,
  PGCONNECT_TIMEOUT: '5',
  NEXT_TELEMETRY_DISABLED: '1',
  CI: '1',
  NO_COLOR: '1',
  DATABASE_SSL: 'disable',
  EMAIL_PROVIDER: 'console',
  DIGEST_PAUSED: '1',
  DATABASE_URL: `postgresql://${user}@${host}:${port}/${database}`,
  SITE_URL: 'http://127.0.0.1:3000',
}
const journal = JSON.parse(readFileSync('drizzle/meta/_journal.json', 'utf8')).entries
function run(program, args, extra = {}) {
  const p = spawnSync(program, args, {
    encoding: 'utf8',
    timeout: 180000,
    env: { ...env, ...extra },
    maxBuffer: 8 * 1024 * 1024,
  })
  if (p.status !== 0) {
    // Don't echo connections, parameters, fixture values or process environments.
    const fail = `${p.stdout}\n${p.stderr}`
      .split('\n')
      .filter((l) =>
        /(?:FAIL\s+src\/|error TS\d+|ERROR:|AssertionError|FATAL:|initdb: error|could not create)/i.test(
          l,
        ),
      )
    for (const line of fail.slice(0, 24))
      console.error(
        line
          .replaceAll(password, '[hidden]')
          .replace(/postgres(?:ql)?:\S+/gi, '[connection]')
          .slice(0, 170),
      )
    const hint = program === 'initdb' || (p.error?.code === 'ENOENT' && !program.includes('/'))
      ? ' Install PostgreSQL client + server binaries and run as a non-root user.'
      : program.endsWith('/vitest')
        ? ' Review the failing tests above; the remaining drill stages did not run.'
        : ''
    throw new Error(`${program}: ${p.error?.code ?? p.signal ?? p.status}.${hint}`)
  }
  return p.stdout.trim()
}
function sql(query, name = database) {
  return run('psql', [
    '-X',
    '--no-password',
    '-v',
    'ON_ERROR_STOP=1',
    '-qAt',
    '-d',
    name,
    '-c',
    query,
  ])
}
function snapshot(name) {
  const tables = sql(
    `select quote_ident(schemaname)||'.'||quote_ident(tablename) from pg_tables where schemaname in ('public','drizzle') order by 1`,
    name,
  ).split('\n')
  assert(tables.length >= 20)
  const hash = createHash('sha256')
  const content = tables.map(
    (t) =>
      `select '${t}' as tab, count(*) as n, coalesce(jsonb_agg(to_jsonb(r) order by to_jsonb(r)::text),'[]'::jsonb)::text as rows from ${t} r`,
  )
  hash.update(sql(`select * from (${content.join(' union all ')}) totals order by tab`, name))
  hash.update(
    sql(
      `select c.relname, c.relrowsecurity, coalesce(c.relacl,acldefault('r',c.relowner))::text, array(select tgname from pg_trigger where tgrelid=c.oid and not tgisinternal order by 1) from pg_class c where c.relnamespace='public'::regnamespace and c.relkind='r' order by 1`,
      name,
    ),
  )
  return { tables: tables.length, hash: hash.digest('hex') }
}
// Pin the standalone 0.1.0 history, not a similarly named private fork.
async function checkUpgrade(expected) {
  const name = 'pollwatch_upgrade_qa'
  const old = join(dir, 'baseline')
  // Maintainers can supply the exact archived initial SQL for an upgrade drill.
  // Neither variant is executed until the complete predecessor fingerprint matches.
  const prior = '.qa/predecessor-init.sql'
  const archived = existsSync(prior)
  if (archived) expected = ['21d12f86b198e6b070e4cc14f60f87cd51da565e87bc5baed9eea8cd3f4a011b', ...expected.slice(1)]
  const index = JSON.parse(readFileSync('drizzle/meta/_journal.json', 'utf8'))
  index.entries = index.entries.slice(0, 19)
  mkdirSync(join(old, 'meta'), { recursive: true })
  writeFileSync(join(old, 'meta', '_journal.json'), JSON.stringify(index))
  const fingerprint = createHash('sha256')
  for (const entry of index.entries) {
    const file = `${entry.tag}.sql`
    const bytes = readFileSync(archived && entry.idx === 0 ? prior : join('drizzle', file))
    fingerprint.update(JSON.stringify(entry)).update(bytes)
    writeFileSync(join(old, file), bytes)
  }
  assert.equal(
    fingerprint.digest('hex'),
    archived ? 'ce29683e300b345be89175228c9bcd12918d5290c6423d352f98625892c08c2c'
      : '4b3e3dbceac96b780bc2ee7e39e0bdee9dd17b6ef3c6b2fda40b6031b0b3ce6c',
    'The released 0.1.0 migration history changed',
  )
  run('createdb', [name])
  const pool = new pg.Pool({ host, port, user, password, database: name, ssl: false, max: 2 })
  try {
    const db = drizzle(pool)
    await migrate(db, { migrationsFolder: old })
    assert.deepEqual(
      sql('select hash from drizzle.__drizzle_migrations order by created_at', name).split('\n'),
      expected.slice(0, 19),
    )
    assert.equal(
      sql(
        `select is_nullable from information_schema.columns where table_name='volunteers' and column_name='birthdate'`,
        name,
      ),
      'NO',
    )
    const {
      rows: [{ id }],
    } = await pool.query(`with
      e as (insert into elections(slug,name,kind,election_date,shift_signups_open) values ('upgrade','Practice election','special','2032-11-02',false) returning id),
      l as (insert into locations(kind,slug,name,street,city,state,postal_code) values ('election_day','hall','Fictional hall','1 Demo Road','Sample','MA','01111') returning id),
      s as (insert into shifts(election_id,location_id,shift_date,starts_at,ends_at,sort_order) select e.id,l.id,'2032-11-02','2032-11-02 15:00+00','2032-11-02 16:00+00',1 from e,l returning id),
      v as (insert into volunteers(first_name,last_name,email,birthdate,street,city,state,postal_code,cell_phone,precinct,confirmed_eligibility) values ('Fictional','Observer','upgrade@example.test','1992-01-02','2 Demo Road','Sample','MA','01111','2025550139','005',true) returning id)
      insert into shift_assignments(shift_id,volunteer_id,slot) select s.id,v.id,'backup' from s,v returning id`)
    const readRoster = async () =>
      (
        await pool.query(
          `select a.id,a.slot,a.volunteer_id,a.shift_id,v.email,v.birthdate::text,v.confirmed_eligibility,v.postal_code,v.precinct,s.starts_at,s.ends_at,l.id as location,e.id as election,e.shift_signups_open from shift_assignments a join volunteers v on v.id=a.volunteer_id join shifts s on s.id=a.shift_id join locations l on l.id=s.location_id join elections e on e.id=s.election_id where a.id=$1`,
          [id],
        )
      ).rows
    const roster = await readRoster()
    assert.equal(roster.length, 1)
    if (options.includes('--tests')) {
      const predecessor = join(dir, 'predecessor.dump')
      run('pg_dump', ['--format=custom', '--file', predecessor, name])
      run('createdb', ['pollwatch_predecessor_qa'])
      run('pg_restore', ['--exit-on-error', '--single-transaction', '--dbname', 'pollwatch_predecessor_qa', predecessor])
    }
    for (let pass = 0; pass < 2; pass++) await migrate(db, { migrationsFolder: 'drizzle' })
    assert.deepEqual(await readRoster(), roster)
    assert.deepEqual(
      sql('select hash from drizzle.__drizzle_migrations order by created_at', name).split('\n'),
      expected,
    )
    assert.equal(
      sql(
        `select is_nullable from information_schema.columns where table_name='volunteers' and column_name='birthdate'`,
        name,
      ),
      'YES',
    )
    assert.equal(
      sql(
        `select s.primary_capacity,s.backup_capacity,a.attendance,v.consent_at is null,v.sms_consent_at is null from shift_assignments a join volunteers v on v.id=a.volunteer_id join shifts s on s.id=a.shift_id`,
        name,
      ),
      '1|1|pending|t|t',
    )
    console.log(
      (archived ? 'Archived SQL. ' : 'Neutral SQL. ') + 'Standalone 0.1.0 upgrade: verified predecessor, closed election, matching site, volunteer, shift and assignment, no inferred consent, safe repeat.',
    )
  } finally {
    await pool.end()
  }
}
async function checkCapacity() {
  const shiftId = sql('select id from shifts order by starts_at limit 1')
  const pool = new pg.Pool({ host, port, user, password, database, ssl: false, max: 6 })
  try {
    const { rows: people } = await pool.query(`insert into volunteers(first_name,last_name,email)
        select 'Fictional', 'Helper', 'qa'||n||'@example.test' from generate_series(1,5) n returning id`)
    await pool.query('update shifts set primary_capacity=2, backup_capacity=0 where id=$1', [
      shiftId,
    ])
    const claim = (id, slot = 'primary') =>
      pool.query(
        'insert into shift_assignments(shift_id,volunteer_id,slot) values ($1,$2,$3) returning id',
        [shiftId, id, slot],
      )
    const settled = await Promise.allSettled(people.map(({ id }) => claim(id)))
    assert.equal(settled.filter((r) => r.status === 'fulfilled').length, 2)
    for (const r of settled) if (r.status === 'rejected') assert.equal(r.reason.code, '23505')
    const lost = people.filter((_, i) => settled[i].status === 'rejected')
    await assert.rejects(claim(lost[0].id, 'backup'), { code: '23505' })
    await assert.rejects(
      pool.query('update shifts set primary_capacity=1 where id=$1', [shiftId]),
      { code: '23514' },
    )
    const id = settled.find((r) => r.status === 'fulfilled').value.rows[0].id
    await pool.query("update shift_assignments set attendance='no_show' where id=$1", [id])
    const replacement = await claim(lost[0].id)
    await assert.rejects(
      pool.query("update shift_assignments set attendance='checked_in' where id=$1", [id]),
      { code: '23505' },
    )
    await pool.query('delete from shift_assignments where id=$1', [replacement.rows[0].id])
    assert.equal(sql('select count(*) from cancellations'), '1')
    await pool.query('insert into waitlist(shift_id,volunteer_id) values ($1,$2)', [
      shiftId,
      lost[1].id,
    ])
    await pool.query(
      "insert into volunteer_cycles(election_id,volunteer_id,approval) select election_id,$1,'declined' from shifts where id=$2",
      [lost[2].id, shiftId],
    )
    await assert.rejects(claim(lost[2].id), { code: '23514' })
    console.log(
      'Seat race: 5 contenders, 2 seats, 2 claims; cap reduction, no-show/replacement, declined status and cancellation verified.',
    )
  } finally {
    await pool.end()
  }
}
let started = false
try {
  // The fresh journal creates an enum, adds a label and uses that label
  // in an index within one transaction. Older servers reject this sequence.
  const version = run('postgres', ['--version']).match(/PostgreSQL\) (\d+)/)
  if (!version || Number(version[1]) < 17) {
    throw new Error('Put PostgreSQL 17 server and client tools first on PATH for this drill.')
  }
  writeFileSync(pw, password + '\n', { flag: 'wx', mode: 0o600 })
  run('initdb', [
    '-D',
    data,
    '--encoding=UTF8',
    '--locale=C',
    '-U',
    user,
    '--auth=scram-sha-256',
    `--pwfile=${pw}`,
  ])
  rmSync(pw)
  run('pg_ctl', [
    '-D',
    data,
    '-l',
    join(dir, 'server.log'),
    '-w',
    '-t',
    '30',
    '-o',
    `-h ${host} -p ${port} -k '' -c shared_buffers=24MB -c max_connections=36`,
    'start',
  ])
  started = true
  assert.equal(realpathSync(sql('show data_directory', 'postgres')), realpathSync(data))
  sql('create role anon nologin; create role authenticated nologin;', 'postgres')
  run('createdb', [database])
  assert.equal(sql('select current_database()'), database)
  for (let pass = 0; pass < 2; pass++) run('node_modules/.bin/tsx', ['scripts/migrate.ts'])
  assert.equal(sql('select bootstrap from drizzle.pollwatcher_installation'), 'pending')
  const expected = journal.map((j) =>
    createHash('sha256')
      .update(readFileSync(`drizzle/${j.tag}.sql`))
      .digest('hex'),
  )
  assert.deepEqual(
    sql('select hash from drizzle.__drizzle_migrations order by created_at').split('\n'),
    expected,
  )
  assert.equal(
    sql(`select count(*) from pg_class c where relnamespace='public'::regnamespace and relkind in ('r','p') and
    (not relrowsecurity or has_table_privilege('anon',c.oid,'select,insert,update,delete,truncate') or has_table_privilege('authenticated',c.oid,'select,insert,update,delete,truncate'))`),
    '0',
  )
  await checkUpgrade(expected)
  assert.equal(sql('select count(*) from volunteers'), '0')
  for (let pass = 0; pass < 2; pass++) run('node_modules/.bin/tsx', ['scripts/seed.ts'])
  assert.equal(sql('select count(*) from shifts'), '3')
  assert.equal(sql('select count(*) from elections where shift_signups_open'), '0')
  console.log(
    `Fresh database: ${expected.length} ledger hashes, repeat migration and closed repeat seed, browser role restrictions verified.`,
  )
  if (options.includes('--tests')) {
    run('createdb', ['pollwatch_staffing_qa'])
    const staffing = new URL(env.DATABASE_URL)
    staffing.pathname = '/pollwatch_staffing_qa'
    run('node_modules/.bin/tsx', ['scripts/migrate.ts'], {
      DATABASE_URL: staffing.href,
      PGDATABASE: 'pollwatch_staffing_qa',
    })
    const log = run(
      'node_modules/.bin/vitest',
      ['run', '--pool=threads', '--maxWorkers=3', '--no-file-parallelism'],
      {
        INTEREST_TEST_DATABASE_URL: env.DATABASE_URL,
        STAFFING_TEST_DATABASE_URL: staffing.href,
        PW_DRILL_DIR: data,
      },
    )
    assert(!/Tests\s+[^\n]*\b(?:skipped|todo)\b/i.test(log), 'Release tests must run without skips')
    console.log(
      log
        .split('\n')
        .filter((l) => /Test Files |Tests +\d+/.test(l))
        .slice(-2)
        .join('\n'),
    )
  }
  await checkCapacity()
  const before = snapshot(database)
  run('pg_dump', ['--format=custom', '--file', archive, database])
  run('createdb', ['pollwatch_restore_qa'])
  run('pg_restore', [
    '--exit-on-error',
    '--single-transaction',
    '--dbname',
    'pollwatch_restore_qa',
    archive,
  ])
  assert.deepEqual(snapshot('pollwatch_restore_qa'), before)
  console.log(
    `Backup and restore: ${before.tables} tables matched including rows, grants, row security, triggers and Drizzle ledger.`,
  )
} catch (e) {
  console.error(
    'Isolated PostgreSQL drill failed:',
    e.code ?? e.message?.replaceAll(password, '[hidden]')?.slice(0, 220),
  )
  if (e.code === 'ERR_ASSERTION')
    console.error(
      String(e.stack)
        .split('\n')
        .filter((l) => l.includes('qa-postgres.mjs'))
        .slice(0, 2)
        .join('\n'),
    )
  process.exitCode = 1
} finally {
  if (started || existsSync(join(data, 'postmaster.pid')))
    run('pg_ctl', ['-D', data, '-m', 'fast', '-w', '-t', '20', 'stop'])
  rmSync(dir, { recursive: true, force: true })
}
