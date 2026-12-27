import 'server-only'

import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto'

import { hashToken, safeEqual } from './password'

export function mfaConfiguration(env: Readonly<Record<string, string | undefined>> = process.env) {
  const mode = env.ADMIN_MFA_REQUIRED
  const required = mode === '1'
  const encoded = env.ADMIN_MFA_ENCRYPTION_KEY ?? ''
  const candidate = Buffer.from(encoded, 'base64url')
  const key = candidate.length === 32 && candidate.toString('base64url') === encoded ? candidate : null
  const invalid = (mode !== undefined && mode !== '' && mode !== '0' && !required) ||
    (encoded !== '' && !key) || (required && !key)
  const health = invalid ? 'unavailable' : required ? 'ready' : 'disabled'
  return { required, key, health } as const
}

export const newSeed = () => randomBytes(20)

export function base32(bytes: Buffer): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let result = ''
  let pending = 0
  let bits = 0
  for (const byte of bytes) {
    pending = (pending << 8) | byte
    bits += 8
    while (bits >= 5) {
      bits -= 5
      result += alphabet[(pending >>> bits) & 31]
    }
  }
  if (bits > 0) result += alphabet[(pending << (5 - bits)) & 31]
  return result
}

// RFC 6238's interoperable SHA-1 profile (RFC 4226 dynamic truncation).
export function totp(seed: Buffer, step: number, digits: 6 | 8 = 6): string {
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(step))
  const mac = createHmac('sha1', seed).update(counter).digest()
  const offset = mac.readUInt8(mac.length - 1) & 15
  const value = (mac.readUInt32BE(offset) & 0x7fffffff) % 10 ** digits
  return String(value).padStart(digits, '0')
}

export function matchTotp(seed: Buffer, input: string, now: number, lastStep: number | null): number | null {
  const code = input.trim()
  if (!/^\d{6}$/.test(code)) return null
  const current = Math.floor(now / 30_000)
  // Refuse every step at or below the most recently accepted one. Prefer the
  // highest match in the unlikely event adjacent steps share the same code.
  let match: number | null = null
  for (const step of [Math.max(0, current - 1), current, current + 1]) {
    if (safeEqual(totp(seed, step), code) && step > (lastStep ?? -1)) match = step
  }
  return match
}

const aad = (userId: string) => Buffer.from(`pollwatcher:totp:v1:${userId}`, 'utf8')

export function encryptSeed(seed: Buffer, key: Buffer, userId: string): string {
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  cipher.setAAD(aad(userId))
  const encrypted = Buffer.concat([cipher.update(seed), cipher.final()])
  return ['v1', nonce.toString('base64url'), encrypted.toString('base64url'), cipher.getAuthTag().toString('base64url')].join('.')
}

export function decryptSeed(value: string, key: Buffer, userId: string): Buffer {
  const parts = value.split('.')
  if (parts.length !== 4 || parts[0] !== 'v1') throw new Error('Invalid authenticator data')
  const [nonce, encrypted, tag] = parts.slice(1).map((part) => Buffer.from(part, 'base64url'))
  if (nonce.length !== 12 || encrypted.length !== 20 || tag.length !== 16) throw new Error('Invalid authenticator data')
  const decipher = createDecipheriv('aes-256-gcm', key, nonce)
  decipher.setAAD(aad(userId))
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(encrypted), decipher.final()])
}

export function generateRecoveryCodes(): string[] {
  return Array.from({ length: 10 }, () => randomBytes(16).toString('hex').replace(/(.{8})(?=.)/g, '$1-'))
}

export function recoveryCodeHash(input: string): string | null {
  if (input.length > 64) return null
  const code = input.toLowerCase().replace(/[\s-]/g, '')
  return /^[a-f0-9]{32}$/.test(code) ? hashToken(`pollwatcher:mfa:recovery:v1:${code}`) : null
}
