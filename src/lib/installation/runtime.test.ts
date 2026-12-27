import { afterEach, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => ({
  connect: vi.fn(), release: vi.fn(), query: vi.fn(), journal: vi.fn(), schema: vi.fn(), initialize: vi.fn(),
}))
vi.mock('pg', () => ({ Pool: class { connect = mock.connect; on() {} } }))
vi.mock('./migrations', () => ({ readJournal: mock.journal, readSchemaStatus: mock.schema, initializeSchema: mock.initialize }))
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks() })

it('returns a safe state before connecting to an unconfigured database', async () => {
  vi.stubEnv('DATABASE_URL', '')
  const { getInstallationState, prepareInstallation } = await import('./runtime')
  expect(await getInstallationState()).toBe('unconfigured')
  await expect(prepareInstallation()).resolves.toBeUndefined()
  expect(mock.connect).not.toHaveBeenCalled()
})

it('offers first-owner setup on a fresh initialized database with a private token and canonical origin', async () => {
  vi.stubEnv('DATABASE_URL', 'postgresql://127.0.0.1/test-only')
  vi.stubEnv('SETUP_TOKEN', 'abcdefghijkl0123456789012345678901234567890')
  vi.stubEnv('SITE_URL', 'https://example.test')
  mock.connect.mockResolvedValue({ release: mock.release, query: mock.query })
  mock.journal.mockReturnValue([])
  mock.schema.mockResolvedValue({ kind: 'ready', bootstrap: 'pending' })
  mock.query.mockResolvedValue({ rows: [{ present: false }] })
  const { getInstallationState } = await import('./runtime')
  expect(await getInstallationState()).toBe('needs-owner')
  vi.stubEnv('SETUP_TOKEN', '')
  expect(await getInstallationState()).toBe('setup-disabled')
  mock.query.mockResolvedValue({ rows: [{ present: true }] })
  expect(await getInstallationState()).toBe('installed')
  expect(mock.initialize).not.toHaveBeenCalled()
})

it('fails startup safely when a database has invalid or unapproved history', async () => {
  vi.stubEnv('DATABASE_URL', 'postgresql://127.0.0.1/test-only')
  vi.stubEnv('DATABASE_ALLOW_UPGRADE', '1')
  mock.connect.mockResolvedValue({ release: mock.release, query: mock.query })
  mock.journal.mockReturnValue([])
  mock.initialize.mockResolvedValue({ kind: 'blocked' })
  const { prepareInstallation } = await import('./runtime')
  await expect(prepareInstallation()).rejects.toThrow('Database startup refused (blocked)')
  expect(mock.initialize).toHaveBeenCalledWith(expect.anything(), [], true)
  expect(mock.release).toHaveBeenCalledOnce()
})
