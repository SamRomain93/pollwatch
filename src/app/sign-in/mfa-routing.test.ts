import { beforeEach, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => ({
  begin: vi.fn(), create: vi.fn(), destroy: vi.fn(), password: vi.fn(),
  lookup: vi.fn(), redeem: vi.fn(), finish: vi.fn(), cancel: vi.fn(),
  change: vi.fn(),
}))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error('redirect:' + url) } }))
vi.mock('@/lib/db', () => ({ db: { query: { users: { findFirst: mock.lookup }, authTokens: { findFirst: async () => undefined } } } }))
vi.mock('@/lib/auth/password', () => ({ hashToken: () => 'test-hash', verifyPassword: mock.password, hashPassword: async () => 'new-hash' }))
vi.mock('@/lib/auth/rate-limit', () => ({ checkRateLimit: async () => ({ allowed: true }), recordAttempt: async () => {} }))
vi.mock('@/lib/auth/session', () => ({
  beginPasswordSignIn: mock.begin, createSession: mock.create, destroySession: mock.destroy,
  finishAdminMfa: mock.finish, cancelAdminMfa: mock.cancel, changeAdminSecurity: mock.change,
}))
vi.mock('@/lib/auth/set-password-token', () => ({ findSetPasswordToken: async () => ({ id: 'token', userId: 'account', purpose: 'admin_invite' }), redeemSetPasswordToken: mock.redeem }))
vi.mock('@/lib/notify/email', () => ({ sendEmail: vi.fn() }))
vi.mock('@/lib/notify/templates', () => ({ passwordResetEmail: vi.fn(), resendActivationEmail: vi.fn() }))

import { activate, signIn } from './actions'
import * as authenticator from './mfa/actions'
import { completeReset } from './reset/actions'
import * as security from '../account/security/actions'

const form = (fields: Record<string, string>) => {
  const data = new FormData()
  for (const [key, value] of Object.entries(fields)) data.set(key, value)
  return data
}
const signInForm = form({ username: 'fixture', password: 'password12345', next: '//other.test/' })
const resetForm = form({ token: 'synthetictoken', password: 'password12345', passwordConfirm: 'password12345', confirmPassword: 'password12345' })

beforeEach(() => {
  vi.resetAllMocks()
  mock.lookup.mockResolvedValue({ id: 'account', role: 'owner', isActive: true, passwordHash: 'verified-hash' })
  mock.password.mockResolvedValue(true)
  mock.create.mockResolvedValue(true)
})

it('introduces the second-factor route after an administrator password without issuing a session', async () => {
  mock.begin.mockResolvedValue('challenge')
  await expect(signIn({}, signInForm)).rejects.toThrow('redirect:/sign-in/mfa')
  expect(mock.begin).toHaveBeenCalledWith('account', 'verified-hash', '/admin')
  expect(mock.create).not.toHaveBeenCalled()
})

it('shows a usable error for an unavailable administrator MFA service', async () => {
  mock.begin.mockResolvedValue('unavailable')
  await expect(signIn({}, signInForm)).resolves.toMatchObject({ errors: { _form: expect.stringContaining('unavailable') } })
  expect(mock.create).not.toHaveBeenCalled()
})

it('keeps password reset and invite redemption out of administrator session issuance', async () => {
  mock.redeem.mockResolvedValue({ id: 'account', role: 'owner', volunteerId: null })
  await expect(completeReset({}, resetForm)).rejects.toThrow('redirect:/sign-in?passwordSet=1')
  expect(mock.create).not.toHaveBeenCalled()
  expect(mock.destroy).toHaveBeenCalledOnce()
})

it('retains the volunteer post-reset session and destination', async () => {
  mock.redeem.mockResolvedValue({ id: 'account', role: 'volunteer', volunteerId: 'profile' })
  await expect(completeReset({}, resetForm)).rejects.toThrow('redirect:/my-shifts?reset=1')
  expect(mock.create).toHaveBeenCalledWith('account', 'new-hash')
})

it('uses the stored challenge destination instead of a submitted second-factor redirect', async () => {
  mock.finish.mockResolvedValue({ status: 'signed-in', next: '/admin/export' })
  await expect(authenticator.verifyAdminCode({}, form({ kind: 'totp', code: '012345', next: '//other.test' })))
    .rejects.toThrow('redirect:/admin/export')
  expect(mock.finish).toHaveBeenCalledWith('totp', '012345')
})

it('returns recovery codes only for the one successful enrollment response', async () => {
  mock.finish.mockResolvedValueOnce({ status: 'signed-in', next: '/admin', recoveryCodes: ['synthetic-code'] })
    .mockResolvedValueOnce({ status: 'expired' })
  const completed = await authenticator.verifyAdminCode({}, form({ kind: 'totp', code: '012345' }))
  expect(completed).toEqual({ recoveryCodes: ['synthetic-code'], next: '/admin' })
  await expect(authenticator.verifyAdminCode(completed, form({ kind: 'totp', code: '012345' })))
    .resolves.toEqual({ error: expect.stringContaining('expired') })
})

it('routes recovery to authenticator replacement, not an administrative surface', async () => {
  mock.finish.mockResolvedValue({ status: 'replacement' })
  await expect(authenticator.verifyAdminCode({}, form({ kind: 'recovery', code: 'synthetic-code' })))
    .rejects.toThrow('redirect:/sign-in/mfa')
})

it('requires a security change action to use both password and authenticator fields', async () => {
  mock.change.mockResolvedValue('replacement')
  await expect(security.updateAdminSecurity({}, form({ intent: 'replace', password: 'pw', code: '123456' })))
    .rejects.toThrow('redirect:/sign-in/mfa')
  expect(mock.change).toHaveBeenCalledWith('replace', 'pw', '123456')
  await expect(security.updateAdminSecurity({}, form({ intent: 'change', password: 'pw', code: '123456' })))
    .resolves.toMatchObject({ error: expect.any(String) })
  expect(mock.change).toHaveBeenCalledOnce()
})

it('directs an expired form to request an activation link without registering again', async () => {
  const input = form({ token: 'expired-fixture', username: 'demo', password: 'fixture-pass-1', confirmPassword: 'fixture-pass-1' })
  const result = await activate({}, input)
  expect(result.errors?._form).not.toMatch(/register again/i)
  expect(result.errors?._form).toMatch(/request a new link/i)
  expect(result).toMatchObject({ requestLink: true })
})
