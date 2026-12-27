import 'server-only'

import { createHash, randomBytes } from 'node:crypto'

export const newKey = () => `pwk_${randomBytes(32).toString('base64url')}`
export const digestKey = (key: string) => createHash('sha256').update(key).digest('hex')

export function bearerKey(request: Request): string | undefined {
  return /^Bearer (pwk_[A-Za-z0-9_-]{43})$/i.exec(request.headers.get('authorization') ?? '')?.[1]
}
