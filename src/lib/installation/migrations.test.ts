import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const load = () => import('./migrations')

describe('bundled Drizzle migrations', () => {
  it('loads the shipped complete journal, hashing exact SQL bytes and splitting Drizzle breakpoints', async () => {
    const { readJournal } = await load()
    const list = readJournal()
    expect(list[0]).toMatchObject({ tag: '0000_init', when: 1785880980911, hash: expect.stringMatching(/^[a-f0-9]{64}$/) })
    expect(list[0].statements.length).toBeGreaterThan(1)
    expect(list.some(({ tag }) => tag === '0019_portable')).toBe(true)
    expect(list.every(({ statements }) => statements.every((s) => !s.includes('--> statement-breakpoint')))).toBe(true)
  })

  it('uses future journal entries rather than a hardcoded end and rejects a missing SQL file', async () => {
    const { readJournal } = await load()
    const folder = mkdtempSync(join(tmpdir(), 'installation-'))
    try {
      mkdirSync(join(folder, 'meta'))
      writeFileSync(join(folder, 'meta/_journal.json'), JSON.stringify({
        version: '7', dialect: 'postgresql', entries: [{ idx: 0, when: 1800000000000, tag: '0042_extra', version: '7', breakpoints: true }],
      }))
      expect(() => readJournal(folder)).toThrow()
      writeFileSync(join(folder, '0042_extra.sql'), 'select 1;--> statement-breakpoint\nselect 2;\n')
      expect(readJournal(folder)[0]).toMatchObject({ tag: '0042_extra', statements: ['select 1;', 'select 2;'] })
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })
})

const migrations = [
  { tag: '0000_first', when: 1, hash: 'first', statements: ['CREATE TABLE "app_alpha" ()'] },
  { tag: '0042_last', when: 2, hash: 'second', statements: ['CREATE TABLE public.app_beta ()'] },
]
const row = (index: number) => ({ hash: migrations[index].hash, created_at: String(migrations[index].when) })

function database(input: {
  rows?: Record<string, unknown>[]; marker?: 'pending' | 'complete'; foreign?: boolean;
  emptyAppSchema?: boolean; failing?: boolean; wrongPath?: boolean;
  publicRelations?: string[];
} = {}) {
  const calls: { sql: string; values?: unknown[] }[] = []
  const rows = [...(input.rows ?? [])]
  let marker = input.marker
  const client = { async query<T>(sql: string, values?: unknown[]): Promise<{ rows: T[] }> {
    calls.push({ sql: sql.trim(), values })
    let result: unknown[] = []
    if (sql.includes('current_schema()')) result = [{ public_path: !input.wrongPath }]
    else if (sql.includes('to_regclass')) result = [{ ledger: input.rows !== undefined || rows.length > 0, marker: Boolean(marker), present: Boolean(marker), ledger_schema: input.emptyAppSchema || input.rows !== undefined || rows.length > 0 }]
    else if (sql.includes('AS occupied')) result = [{ occupied: Boolean(input.foreign) }]
    else if (sql.includes('SELECT hash, created_at')) result = rows
    else if (sql.includes('AS relation_name')) result = (input.publicRelations ?? ['app_alpha', 'app_beta'].slice(0, rows.length)).map((relation_name) => ({ relation_name }))
    else if (sql.includes('SELECT singleton, bootstrap')) result = [{ singleton: true, bootstrap: marker }]
    else if (sql.includes('INSERT INTO drizzle.__drizzle_migrations')) rows.push({ hash: values?.[0], created_at: values?.[1] })
    else if (sql.includes('INSERT INTO drizzle.pollwatcher_installation')) marker = values?.[0] as typeof marker
    else if (sql === migrations[1].statements[0] && input.failing) throw new Error('private postgres details')
    return { rows: result as T[] }
  } }
  return { client, calls }
}

describe('migration database guard', () => {
  it('takes the lock before inspecting, installs the entire fresh journal, re-verifies ledger, then commits', async () => {
    const { initializeSchema } = await load()
    const { client, calls } = database()
    await expect(initializeSchema(client, migrations, false)).resolves.toMatchObject({ kind: 'ready', bootstrap: 'pending', applied: 2, expected: 2 })
    const sql = calls.map((call) => call.sql)
    expect(sql[0]).toBe('BEGIN ISOLATION LEVEL READ COMMITTED')
    expect(sql.findIndex((s) => s.includes('pg_advisory_xact_lock'))).toBeLessThan(sql.findIndex((s) => s.includes('current_schema()')))
    expect(sql.indexOf(migrations[0].statements[0])).toBeLessThan(sql.indexOf(migrations[1].statements[0]))
    expect(calls.filter((call) => call.sql.includes('INSERT INTO drizzle.__drizzle_migrations')).map((call) => call.values)).toEqual([['first', 1], ['second', 2]])
    expect(sql.indexOf(migrations[1].statements[0])).toBeLessThan(sql.findIndex((s) => s.includes('SELECT hash, created_at')))
    expect(sql.at(-1)).toBe('COMMIT')
  })

  it.each([
    { foreign: true }, { emptyAppSchema: true }, { rows: [] }, { wrongPath: true },
    { rows: [row(1)] }, { rows: [{ ...row(0), hash: 'changed' }] },
    { rows: [row(0), row(0)] }, { rows: [row(0), row(1), { hash: 'newer', created_at: '3' }] },
  ])('refuses to change an unrecognized target even with upgrade opt-in (%j)', async (input) => {
    const { initializeSchema } = await load()
    const { client, calls } = database(input)
    await expect(initializeSchema(client, migrations, true)).resolves.toMatchObject({ kind: 'blocked' })
    expect(calls.map(({ sql }) => sql).join('\n')).not.toMatch(/CREATE|INSERT|create app_/)
  })

  it('requires explicit opt-in for a legacy prefix, applies only the suffix and permanently closes browser claims', async () => {
    const { initializeSchema } = await load()
    const { client, calls } = database({ rows: [row(0)] })
    await expect(initializeSchema(client, migrations, false)).resolves.toMatchObject({ kind: 'upgrade-required' })
    expect(calls.map(({ sql }) => sql).join('\n')).not.toMatch(/CREATE|INSERT|create app_/)
    await expect(initializeSchema(client, migrations, true)).resolves.toMatchObject({ kind: 'ready', bootstrap: 'complete', applied: 2 })
    expect(calls.map(({ sql }) => sql)).not.toContain(migrations[0].statements[0])
    expect(calls.map(({ sql }) => sql)).toContain(migrations[1].statements[0])
  })

  it.each([{ names: [] }, { names: ['app_alpha', 'unrelated_table'] }, { names: ['db_view'] }])('does not adopt a matching ledger on an unrelated or mixed schema (%j)', async ({ names }) => {
    const { initializeSchema } = await load()
    const { client, calls } = database({ rows: [row(0)], publicRelations: names })
    await expect(initializeSchema(client, migrations, true)).resolves.toMatchObject({ kind: 'blocked' })
    expect(calls.map(({ sql }) => sql).join('\n')).not.toMatch(/CREATE|INSERT/)
  })

  it('needs upgrade permission for an incomplete tracked install but does not replace its marker', async () => {
    const { initializeSchema } = await load()
    const { client, calls } = database({ rows: [row(0)], marker: 'pending' })
    await expect(initializeSchema(client, migrations, false)).resolves.toMatchObject({ kind: 'upgrade-required' })
    await expect(initializeSchema(client, migrations, true)).resolves.toMatchObject({ kind: 'ready', bootstrap: 'pending' })
    expect(calls.some(({ sql }) => sql.includes('INSERT INTO drizzle.pollwatcher_installation'))).toBe(false)
  })

  it('is idempotent for a current, tracked install', async () => {
    const { initializeSchema } = await load()
    const { client, calls } = database({ rows: [row(0), row(1)], marker: 'complete' })
    await expect(initializeSchema(client, migrations, false)).resolves.toMatchObject({ kind: 'ready', bootstrap: 'complete', latest: '0042_last' })
    expect(calls.map(({ sql }) => sql).join('\n')).not.toMatch(/CREATE|INSERT|create app_/)
  })

  it('rolls back failed initialization without including database error details', async () => {
    const { initializeSchema } = await load()
    const { client, calls } = database({ failing: true })
    await expect(initializeSchema(client, migrations, false)).resolves.toEqual({ kind: 'unavailable' })
    expect(calls.at(-1)?.sql).toBe('ROLLBACK')
    expect(calls.some(({ sql }) => sql === 'COMMIT')).toBe(false)
  })
})

it('allows only the pinned predecessor initial SQL, not altered history or a partial baseline', async () => {
  const { readSchemaStatus, readJournal } = await load()
  const journal = readJournal()
  const rows = journal.map(({ hash, when }) => ({ hash, created_at: String(when) }))
  rows[0].hash = '21d12f86b198e6b070e4cc14f60f87cd51da565e87bc5baed9eea8cd3f4a011b'
  const read = (ledger = rows, migrations = journal) => readSchemaStatus(database({ rows: ledger, marker: 'complete' }).client, migrations)
  expect(await read()).toMatchObject({ kind: 'ready', bootstrap: 'complete' })
  expect(await read(rows.slice(0, 18))).toEqual({ kind: 'blocked' })
  expect(await read(rows, [{ ...journal[0], hash: 'other' }, ...journal.slice(1)])).toEqual({ kind: 'blocked' })
  for (const index of [0, 1, 18, rows.length - 1]) {
    for (const change of [{ hash: 'unrecognized' }, { created_at: '0' }]) {
      expect(await read(rows.map((r, i) => i === index ? { ...r, ...change } : r))).toEqual({ kind: 'blocked' })
    }
  }
})
