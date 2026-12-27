import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export type Migration = { tag: string; when: number; hash: string; statements: string[] }
export type Bootstrap = 'pending' | 'complete'
export type SchemaStatus =
  | { kind: 'ready'; applied: number; expected: number; latest: string; bootstrap: Bootstrap }
  | { kind: 'upgrade-required'; applied: number; expected: number }
  | { kind: 'fresh' | 'blocked' | 'unconfigured' | 'unavailable' | 'invalid-release' }

type LedgerRow = { hash: unknown; created_at: unknown }
export type DatabaseClient = {
  query<T>(sql: string, values?: unknown[]): Promise<{ rows: T[] }>
}

export function readJournal(folder = join(process.cwd(), 'drizzle')): Migration[] {
  const journal = JSON.parse(readFileSync(join(folder, 'meta', '_journal.json'), 'utf8')) as {
    version?: unknown; dialect?: unknown; entries?: unknown
  }
  if (journal.version !== '7' || journal.dialect !== 'postgresql' ||
      !Array.isArray(journal.entries) || !journal.entries.length) throw new Error('Invalid migration journal')
  const seen = new Set<string>()
  let last = 0
  return journal.entries.map((entry, idx) => {
    const { idx: position, tag, when, version } = entry ?? {}
    if (position !== idx || version !== '7' || typeof tag !== 'string' || !/^\d{4,}_[a-zA-Z0-9_]+$/.test(tag) ||
        seen.has(tag) || !Number.isSafeInteger(when) || when <= last) throw new Error('Invalid migration entry')
    last = when
    seen.add(tag)
    const bytes = readFileSync(join(folder, `${tag}.sql`))
    const statements = bytes.toString('utf8').split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean)
    if (!statements.length) throw new Error('Empty migration')
    return { tag, when, hash: createHash('sha256').update(bytes).digest('hex'), statements }
  })
}

// One database-scoped transaction lock for startup (including serverless cold starts)
// and the owner claim. This needs a direct or session-pooler connection.
export const INSTALL_LOCK = 'SELECT pg_catalog.pg_advisory_xact_lock(1581622096, 147733249)'

// Managed Supabase schemas, default ACLs and extension-owned objects are
// infrastructure (also present on blank projects). The legacy migrations revoke
// broad public-schema grants, so any other application-owned object is a veto.
const OCCUPIED = `SELECT (
  EXISTS (
    SELECT 1 FROM pg_catalog.pg_namespace n
    WHERE n.nspname NOT IN ('public', 'information_schema', 'auth', 'storage', 'realtime',
      'extensions', 'graphql', 'graphql_public', 'vault', 'net', 'cron', 'pgbouncer',
      'supabase_migrations', 'supabase_functions', '_realtime', 'pgsodium', 'pgsodium_masks')
      AND n.nspname !~ '^pg_'
  ) OR EXISTS (
    SELECT 1 FROM pg_catalog.pg_depend d
    WHERE d.refclassid = 'pg_catalog.pg_namespace'::regclass
      AND d.refobjid = 'public'::regnamespace
      AND d.classid NOT IN ('pg_catalog.pg_extension'::regclass, 'pg_catalog.pg_default_acl'::regclass)
      AND NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_depend e
        WHERE e.classid = d.classid AND e.objid = d.objid
          AND e.refclassid = 'pg_catalog.pg_extension'::regclass AND e.deptype = 'e'
      )
  )
) AS occupied`

// A well-formed legacy ledger alone cannot identify a database. Recognize the
// public table/view footprint of its exact prefix, not just an object named users.
// Drizzle-generated DDL uses standard identifiers and statement breakpoints.
const identifier = String.raw`(?:"([a-zA-Z_][\w]*)"|([a-zA-Z_][\w]*))`
const publicRelation = String.raw`(?:(?:"public"|public)\s*\.\s*)?${identifier}`
const createRelation = new RegExp(String.raw`^\s*CREATE\s+(?:OR\s+REPLACE\s+)?(?:TABLE|MATERIALIZED\s+VIEW|VIEW)\s+(?:IF\s+NOT\s+EXISTS\s+)?${publicRelation}(?=\s|\()`, 'gim')
const dropRelation = new RegExp(String.raw`^\s*DROP\s+(?:TABLE|MATERIALIZED\s+VIEW|VIEW)\s+(?:IF\s+EXISTS\s+)?${publicRelation}(?=\s|;)`, 'gim')
const renameRelation = new RegExp(String.raw`^\s*ALTER\s+(?:TABLE|MATERIALIZED\s+VIEW|VIEW)\s+(?:IF\s+EXISTS\s+)?${publicRelation}\s+RENAME\s+TO\s+${identifier}(?=\s|;)`, 'gim')

async function matchesLegacyRelations(client: DatabaseClient, prefix: Migration[]): Promise<boolean> {
  const expected = new Set<string>()
  for (const migration of prefix) {
    for (const statement of migration.statements) {
      const changes = [createRelation, dropRelation, renameRelation].flatMap((pattern, op) =>
        [...statement.matchAll(pattern)].map((match) => ({ op, match })),
      ).sort((a, b) => (a.match.index ?? 0) - (b.match.index ?? 0))
      for (const { op, match: [, quoted, unquoted, nextQuoted, nextUnquoted] } of changes) {
        const name = quoted ?? unquoted.toLowerCase()
        if (op === 0) expected.add(name)
        else expected.delete(name)
        if (op === 2) expected.add(nextQuoted ?? nextUnquoted.toLowerCase())
      }
    }
  }
  if (!expected.size) return false
  const { rows } = await client.query<{ relation_name: string }>(`
    SELECT r.relname AS relation_name FROM pg_catalog.pg_class r
    WHERE r.relnamespace = 'public'::regnamespace AND r.relkind IN ('r', 'p', 'f', 'v', 'm')
      AND NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_depend d WHERE d.classid = 'pg_catalog.pg_class'::regclass
          AND d.objid = r.oid AND d.refclassid = 'pg_catalog.pg_extension'::regclass AND d.deptype = 'e'
      )
    LIMIT $1`, [expected.size + 1])
  return rows.length === expected.size && rows.every((row) => expected.has(row.relation_name))
}

async function inspect(client: DatabaseClient, migrations: Migration[]): Promise<SchemaStatus> {
  const { rows: [path] } = await client.query<{ public_path: boolean }>(
    `SELECT current_schema() = 'public' AS public_path`,
  )
  if (!path?.public_path) return { kind: 'blocked' }
  const { rows: [catalog] } = await client.query<{ ledger: boolean; marker: boolean; ledger_schema: boolean }>(`
    SELECT pg_catalog.to_regclass('drizzle.__drizzle_migrations') IS NOT NULL AS ledger,
           pg_catalog.to_regclass('drizzle.pollwatcher_installation') IS NOT NULL AS marker,
           pg_catalog.to_regnamespace('drizzle') IS NOT NULL AS ledger_schema`)
  if (!catalog?.ledger) {
    if (!catalog || catalog.ledger_schema || catalog.marker) return { kind: 'blocked' }
    const { rows } = await client.query<{ occupied: boolean }>(OCCUPIED)
    return { kind: rows[0]?.occupied === false ? 'fresh' : 'blocked' }
  }

  const { rows } = await client.query<LedgerRow>(
    'SELECT hash, created_at FROM drizzle.__drizzle_migrations ORDER BY created_at, id LIMIT $1',
    [migrations.length + 1],
  )
  // An earlier standalone baseline supplied two transient state defaults. Migration
  // 0019 already drops them. Only accept that exact released SQL and ledger prefix;
  // never edit the database's recorded history or accept an arbitrary equivalent.
  const predecessor = rows.length >= 19 && migrations[0]?.tag === '0000_init' &&
    migrations[0].hash === '0ddfaca61378e7282a7c9f73303951cb1585154bd8091909223822ae00fa25be' &&
    rows[0].hash === '21d12f86b198e6b070e4cc14f60f87cd51da565e87bc5baed9eea8cd3f4a011b' &&
    createHash('sha256').update(rows.slice(0, 19).map(r => `${r.hash}:${r.created_at}`).join('|')).digest('hex') ===
      'c9bf447f597293875362a765fbfdb2885658a873ff70ede3d9ca10404622c663'
  if (!rows.length || rows.length > migrations.length || rows.some((row, i) =>
    (row.hash !== migrations[i].hash && !(i === 0 && predecessor)) ||
    String(row.created_at) !== String(migrations[i].when),
  )) return { kind: 'blocked' }

  const applied = rows.length
  const expected = migrations.length
  if (!catalog.marker) return await matchesLegacyRelations(client, migrations.slice(0, applied))
    ? { kind: 'upgrade-required', applied, expected }
    : { kind: 'blocked' }
  const { rows: markers } = await client.query<{ singleton: boolean; bootstrap: Bootstrap }>(
    'SELECT singleton, bootstrap FROM drizzle.pollwatcher_installation LIMIT 2',
  )
  const marker = markers[0]
  if (markers.length !== 1 || marker.singleton !== true || !['pending', 'complete'].includes(marker.bootstrap)) {
    return { kind: 'blocked' }
  }
  return applied === expected
    ? { kind: 'ready', applied, expected, latest: migrations.at(-1)!.tag, bootstrap: marker.bootstrap }
    : { kind: 'upgrade-required', applied, expected }
}

export async function readSchemaStatus(client: DatabaseClient, migrations: Migration[]): Promise<SchemaStatus> {
  try {
    return await inspect(client, migrations)
  } catch {
    return { kind: 'unavailable' }
  }
}

export async function initializeSchema(
  client: DatabaseClient,
  migrations: Migration[],
  allowUpgrade: boolean,
): Promise<SchemaStatus> {
  try {
    await client.query('BEGIN ISOLATION LEVEL READ COMMITTED')
    await client.query("SET LOCAL lock_timeout = '15s'")
    await client.query("SET LOCAL statement_timeout = '45s'")
    await client.query(INSTALL_LOCK)
    const status = await inspect(client, migrations)
    if (status.kind !== 'fresh' && !(allowUpgrade && status.kind === 'upgrade-required')) {
      await client.query('ROLLBACK')
      return status
    }
    await client.query('SET LOCAL search_path = public, pg_temp')
    if (status.kind === 'fresh') {
      await client.query('CREATE SCHEMA drizzle')
      await client.query(`CREATE TABLE drizzle.__drizzle_migrations (
        id serial PRIMARY KEY, hash text NOT NULL, created_at bigint NOT NULL UNIQUE
      )`)
    }
    const { rows: [catalog] } = await client.query<{ present: boolean }>(
      `SELECT pg_catalog.to_regclass('drizzle.pollwatcher_installation') IS NOT NULL AS present`,
    )
    if (!catalog?.present) {
      await client.query(`CREATE TABLE drizzle.pollwatcher_installation (
        singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
        bootstrap text NOT NULL CHECK (bootstrap IN ('pending', 'complete'))
      )`)
      await client.query('ALTER TABLE drizzle.pollwatcher_installation ENABLE ROW LEVEL SECURITY')
      await client.query('REVOKE ALL ON TABLE drizzle.pollwatcher_installation FROM PUBLIC')
      await client.query('INSERT INTO drizzle.pollwatcher_installation (bootstrap) VALUES ($1)',
        [status.kind === 'fresh' ? 'pending' : 'complete'])
    }
    for (const migration of migrations.slice(status.kind === 'upgrade-required' ? status.applied : 0)) {
      for (const statement of migration.statements) await client.query(statement)
      await client.query('INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ($1, $2)',
        [migration.hash, migration.when])
    }
    const verified = await inspect(client, migrations)
    if (verified.kind !== 'ready') throw new Error('Unverified migration result')
    await client.query('COMMIT')
    return verified
  } catch {
    await client.query('ROLLBACK').catch(() => undefined)
    return { kind: 'unavailable' }
  }
}
