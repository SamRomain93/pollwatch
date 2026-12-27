import { beforeEach, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  origin: 'https://example.test',
  host: 'example.test',
  user: null as { role: string } | null,
  ownerId: 'new-owner',
  createSession: vi.fn(),
  bootstrap: vi.fn(),
  schemaHealth: vi.fn(),
  getPolicy: vi.fn(),
  mail: vi.fn(),
  redirect: vi.fn((where: string) => {
    throw new Error(`redirect:${where}`)
  }),
  notFound: vi.fn(() => {
    throw new Error('not found')
  }),
}))
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ origin: m.origin, host: m.host }),
}))
vi.mock('next/navigation', () => ({ redirect: m.redirect, notFound: m.notFound }))
vi.mock('../auth/session', () => ({
  getSessionUser: async () => m.user,
  beginPasswordSignIn: m.createSession,
}))
vi.mock('../auth/dal', () => ({ requireUser: async () => m.user ?? m.redirect('/sign-in') }))
vi.mock('./runtime', () => ({ bootstrapOwner: m.bootstrap, getInstallationHealth: m.schemaHealth }))
vi.mock('../policy', () => ({ getPolicy: m.getPolicy }))
vi.mock('../notify/email', () => ({ emailSetup: m.mail }))

const token = 'abcdefghijkl0123456789012345678901234567890'
function form(candidate = token) {
  const values = new FormData()
  for (const [key, value] of Object.entries({
    setupToken: candidate,
    organization: 'Example Team', jurisdiction: 'Example County', state: 'ZZ', publicEmail: 'team@example.test',
    username: 'example-owner',
    password: 'example-pass-12',
    confirmPassword: 'example-pass-12',
  }))
    values.set(key, value)
  return values
}

beforeEach(() => {
  vi.stubEnv('SETUP_TOKEN', token)
  vi.stubEnv('SITE_URL', 'https://example.test')
  m.origin = 'https://example.test'
  m.host = 'example.test'
  m.user = null
  m.getPolicy.mockReset().mockResolvedValue(null)
  m.mail.mockReset().mockReturnValue({ ok: false })
  m.bootstrap
    .mockReset()
    .mockResolvedValue({ kind: 'created', userId: m.ownerId, passwordHash: 'synthetic' })
  m.createSession.mockReset().mockResolvedValue('signed-in')
  m.schemaHealth
    .mockReset()
    .mockResolvedValue({ schema: { kind: 'ready', applied: 19, expected: 19, latest: '0042_new' } })
})

it('denies cross-origin, missing/wrong tokens, and signed-in account claims before a write', async () => {
  const { createOwner } = await import('../../app/install/actions')
  m.origin = 'https://foreign.test'
  expect(await createOwner({}, form())).toHaveProperty('error')
  m.origin = 'https://example.test'
  m.host = 'forwarded-unknown.test'
  expect(await createOwner({}, form())).toHaveProperty('error')
  m.host = 'example.test'
  expect(await createOwner({}, form('not-the-setup-token'))).toHaveProperty('error')
  m.user = { role: 'volunteer' }
  expect(await createOwner({}, form())).toHaveProperty('error')
  expect(m.bootstrap).not.toHaveBeenCalled()
  expect(m.createSession).not.toHaveBeenCalled()
})

it('creates a normal application session only for the owner returned by the locked transaction', async () => {
  const { createOwner } = await import('../../app/install/actions')
  m.bootstrap.mockResolvedValueOnce({ kind: 'closed' })
  expect(await createOwner({}, form())).toHaveProperty('error')
  expect(m.createSession).not.toHaveBeenCalled()
  await expect(createOwner({}, form())).rejects.toThrow('redirect:/admin/setup')
  expect(m.createSession).toHaveBeenCalledExactlyOnceWith(m.ownerId, 'synthetic', '/admin/setup')
})

it.each([
  ['challenge', '/sign-in/mfa'],
  ['invalid', '/sign-in?next=%2Fadmin%2Fsetup'],
  ['unavailable', '/sign-in?next=%2Fadmin%2Fsetup'],
])('routes first login through normal authentication: %s', async (outcome, destination) => {
  const { createOwner } = await import('../../app/install/actions')
  m.createSession.mockResolvedValueOnce(outcome)
  await expect(createOwner({}, form())).rejects.toThrow(`redirect:${destination}`)
})

it('falls back to ordinary sign-in when session creation fails after the committed claim', async () => {
  const { createOwner } = await import('../../app/install/actions')
  m.createSession.mockRejectedValue(new Error('private error'))
  await expect(createOwner({}, form())).rejects.toThrow('redirect:/sign-in?next=%2Fadmin%2Fsetup')
})

it('never reads detailed health for a visitor or a signed-in non-owner', async () => {
  const { default: Health } = await import('../../app/admin/health/page')
  await expect(Health()).rejects.toThrow('redirect:/sign-in')
  m.user = { role: 'super' }
  await expect(Health()).rejects.toThrow('not found')
  expect(m.schemaHealth).not.toHaveBeenCalled()
  expect(m.getPolicy).not.toHaveBeenCalled()
  expect(m.mail).not.toHaveBeenCalled()
  m.user = { role: 'owner' }
  expect(await Health()).toBeDefined()
  expect(m.schemaHealth).toHaveBeenCalledOnce()
  expect(m.getPolicy).toHaveBeenCalledOnce()
  expect(m.mail).toHaveBeenCalledOnce()
})
