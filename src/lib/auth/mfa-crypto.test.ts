import { describe, expect, it } from 'vitest'

import * as mfa from './mfa-crypto'

const secret = Buffer.from('12345678901234567890', 'ascii')
const key = Buffer.alloc(32, 17)
const user = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

describe('administrator authenticator primitives', () => {
  it.each([
    [59, '94287082'], [1111111109, '07081804'], [1111111111, '14050471'],
    [1234567890, '89005924'], [2000000000, '69279037'], [20000000000, '65353130'],
  ])('matches the RFC 6238 SHA-1 vector at %d', (seconds, otp) => {
    expect(mfa.totp(secret, Math.floor(seconds / 30), 8)).toBe(otp)
  })

  it('accepts one adjacent step but never reuses an accepted step', () => {
    const code = mfa.totp(secret, 5)
    expect(mfa.matchTotp(secret, code, 4 * 30_000, null)).toBe(5)
    expect(mfa.matchTotp(secret, code, 5 * 30_000, 5)).toBeNull()
    expect(mfa.matchTotp(secret, code, 7 * 30_000, null)).toBeNull()
    expect(mfa.matchTotp(secret, '1234e5', 5 * 30_000, null)).toBeNull()
  })

  it('encodes an authenticator key using unpadded RFC 4648 Base32', () => {
    expect(mfa.base32(secret)).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ')
  })

  it('authenticates encrypted seeds against another account, a wrong key, and tampering', () => {
    const encrypted = mfa.encryptSeed(secret, key, user)
    expect(encrypted).not.toContain(secret.toString('base64url'))
    expect(mfa.encryptSeed(secret, key, user)).not.toBe(encrypted)
    expect(mfa.decryptSeed(encrypted, key, user)).toEqual(secret)
    expect(() => mfa.decryptSeed(encrypted, key, user + '1')).toThrow()
    expect(() => mfa.decryptSeed(encrypted, Buffer.alloc(32, 18), user)).toThrow()
    const parts = encrypted.split('.')
    parts[2] = Buffer.alloc(20).toString('base64url')
    expect(() => mfa.decryptSeed(parts.join('.'), key, user)).toThrow()
  })

  it('creates ten distinct 128-bit recovery codes and normalizes only their presentation', () => {
    const codes = mfa.generateRecoveryCodes()
    expect(new Set(codes).size).toBe(10)
    for (const code of codes) {
      expect(code).toMatch(/^(?:[a-f0-9]{8}-){3}[a-f0-9]{8}$/)
      expect(mfa.recoveryCodeHash(code)).toMatch(/^[a-f0-9]{64}$/)
      expect(mfa.recoveryCodeHash(code)).toBe(mfa.recoveryCodeHash(code.toUpperCase().replaceAll('-', ' ')))
    }
    expect(mfa.recoveryCodeHash('123456')).toBeNull()
  })

  it('distinguishes disabled, required, and invalid configuration', () => {
    expect(mfa.mfaConfiguration({})).toEqual({ required: false, key: null, health: 'disabled' })
    expect(mfa.mfaConfiguration({ ADMIN_MFA_REQUIRED: '1' }).health).toBe('unavailable')
    expect(mfa.mfaConfiguration({ ADMIN_MFA_REQUIRED: 'false' }).health).toBe('unavailable')
    expect(mfa.mfaConfiguration({ ADMIN_MFA_REQUIRED: '1', ADMIN_MFA_ENCRYPTION_KEY: key.toString('base64url') }))
      .toEqual({ required: true, key, health: 'ready' })
    expect(mfa.mfaConfiguration({ ADMIN_MFA_REQUIRED: '1', ADMIN_MFA_ENCRYPTION_KEY: key.toString('base64') }).health)
      .toBe('unavailable')
  })
})
