/**
 * Password and token primitives.
 *
 * Deliberately not marked `server-only`: these are pure functions over strings
 * with no request context, and `scripts/create-admin.ts` shares them so that
 * the CLI and the app hash passwords identically. The `node:crypto` import is
 * what keeps this out of a client bundle.
 */

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

import bcrypt from 'bcryptjs'

const BCRYPT_ROUNDS = 12

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, BCRYPT_ROUNDS)
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash)
}

/**
 * Burn roughly the same time as a real bcrypt comparison when the username does
 * not exist, so response timing does not reveal which usernames are registered.
 */
const DUMMY_HASH = '$2b$12$Xv8yXfXTTEaXNizCaZFnKOxr4NBb9VCBNdYzW6kBewjXyH8A7ZcBy'
export async function fakeVerify(): Promise<void> {
  await bcrypt.compare('not-a-real-password', DUMMY_HASH)
}

/** URL-safe random token for email confirmation links and session cookies. */
export function generateToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url')
}

/**
 * Tokens are stored hashed. SHA-256 is right here (unlike for passwords):
 * the input is already 256 bits of entropy, so there is nothing to brute-force,
 * and lookups need to be fast and constant-time.
 */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a)
  const bufB = Buffer.from(b)
  if (bufA.length !== bufB.length) return false
  return timingSafeEqual(bufA, bufB)
}
