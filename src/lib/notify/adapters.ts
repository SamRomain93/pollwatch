// Server-side only; also used by the standalone email-check CLI.
import { createHmac, timingSafeEqual } from 'node:crypto'

export const adapterTimeout = 10_000

export function finalHttps(raw?: string): string | undefined {
  if (!raw || !/^https:\/\//i.test(raw) || /[\s\\#\x00-\x1f\x7f]/.test(raw)) return
  if (!URL.canParse(raw)) return
  const url = new URL(raw)
  if (url.protocol === 'https:' && !url.username && !url.password && !/^https:\/\/[^/]*@/i.test(raw)) return url.href
}

export function tlsEnabled() {
  return process.env.NODE_TLS_REJECT_UNAUTHORIZED !== '0'
}

export function signingSecret(value?: string) {
  return value && /^[\x21-\x7e]{32,512}$/.test(value) ? value : undefined
}

type SignatureContext = 'pw-mail-send-v1' | 'pw-mail-event-v1' | 'pw-sms-event-v1'
function digest(context: SignatureContext, secret: string, timestamp: string, body: string | Buffer) {
  return createHmac('sha256', secret).update(`${context}.${timestamp}.`).update(body).digest()
}

export function signedHeaders(context: SignatureContext, secret: string, body: string) {
  const timestamp = String(Math.floor(Date.now() / 1000))
  return {
    'X-PW-Timestamp': timestamp,
    'X-PW-Signature': `v1=${digest(context, secret, timestamp, body).toString('hex')}`,
  }
}

export function freshTimestamp(timestamp: string) {
  return /^[0-9]{10}$/.test(timestamp) && Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp)) <= 300
}

export function authenticBody(context: SignatureContext, secret: string, headers: Headers, body: Buffer) {
  const timestamp = headers.get('x-pw-timestamp') ?? ''
  const signature = headers.get('x-pw-signature') ?? ''
  if (!freshTimestamp(timestamp) || !/^v1=[0-9a-f]{64}$/.test(signature)) return false
  return timingSafeEqual(Buffer.from(signature.slice(3), 'hex'), digest(context, secret, timestamp, body))
}

// Cap response/callback memory use, even for chunked bodies. Never parse before authenticating.
export async function readLimited(input: Request | Response, limit = 32 * 1024, signal?: AbortSignal): Promise<Buffer> {
  const reader = input.body?.getReader()
  if (!reader) return Buffer.alloc(0)
  const chunks: Uint8Array[] = []
  let length = 0
  const cancel = () => { void reader.cancel().catch(() => {}) }
  signal?.addEventListener('abort', cancel, { once: true })
  try {
    signal?.throwIfAborted()
    if (Number(input.headers.get('content-length')) > limit) throw new RangeError('Body too large')
    for (;;) {
      const part = await reader.read()
      signal?.throwIfAborted()
      if (part.done) break
      length += part.value.byteLength
      if (length > limit) throw new RangeError('Body too large')
      chunks.push(part.value)
    }
    return Buffer.concat(chunks, length)
  } catch (error) {
    cancel()
    throw error
  } finally {
    signal?.removeEventListener('abort', cancel)
    reader.releaseLock()
  }
}

function credential(value?: string) {
  return value && /^[\x20-\x7e]{1,4096}$/.test(value) && value.trim() ? value : undefined
}

export function oauthConfig() {
  const url = finalHttps(process.env.EMAIL_OAUTH_TOKEN_URL?.trim())
  const clientId = credential(process.env.EMAIL_OAUTH_CLIENT_ID)
  const secret = credential(process.env.EMAIL_OAUTH_CLIENT_SECRET)
  const refresh = credential(process.env.EMAIL_OAUTH_REFRESH_TOKEN)
  const method = process.env.EMAIL_OAUTH_CLIENT_AUTH ?? 'client_secret_basic'
  const scope = process.env.EMAIL_OAUTH_SCOPE || undefined
  if (!url || !clientId || !secret || !refresh ||
      (method !== 'client_secret_basic' && method !== 'client_secret_post') ||
      (scope !== undefined && !/^[\x21\x23-\x5B\x5D-\x7E]+( [\x21\x23-\x5B\x5D-\x7E]+)*$/.test(scope))) return
  return { url, clientId, secret, refresh, method, scope }
}

type OAuth = NonNullable<ReturnType<typeof oauthConfig>>
type Session = {
  key: string
  refresh: string
  access?: string
  expires: number
  pending?: Promise<string>
}
let session: Session | undefined

const encodeFormField = (value: string) => new URLSearchParams([['v', value]]).toString().slice(2)
const bearer = /^[A-Za-z0-9._~+\/-]+=*$/

async function refreshOAuth(config: OAuth, state: Session) {
  const body = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: state.refresh })
  const headers: Record<string, string> = { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' }
  if (config.method === 'client_secret_post') {
    body.set('client_id', config.clientId)
    body.set('client_secret', config.secret)
  } else {
    headers.Authorization = 'Basic ' + Buffer.from(`${encodeFormField(config.clientId)}:${encodeFormField(config.secret)}`).toString('base64')
  }
  if (config.scope) body.set('scope', config.scope)
  const started = Date.now()
  try {
    if (!tlsEnabled()) throw new Error()
    const response = await fetch(config.url, {
      method: 'POST', headers, body: body.toString(), cache: 'no-store', redirect: 'error',
      signal: AbortSignal.timeout(adapterTimeout),
    })
    if (!response.ok) {
      void response.body?.cancel().catch(() => {})
      throw new Error()
    }
    const token = JSON.parse((await readLimited(response)).toString('utf8'))
    if (typeof token?.access_token !== 'string' || token.access_token.length > 8192 || !bearer.test(token.access_token) ||
      typeof token.token_type !== 'string' || token.token_type.toLowerCase() !== 'bearer' ||
      (token.expires_in !== undefined && (!Number.isSafeInteger(token.expires_in) || token.expires_in <= 0)) ||
      (token.refresh_token !== undefined && !credential(token.refresh_token))) throw new Error()
    const seconds = Math.min(token.expires_in ?? 0, 3600)
    const expires = started + (seconds - Math.min(30, Math.floor(seconds / 10))) * 1000
    if (seconds && expires <= Date.now()) throw new Error()
    state.access = token.access_token
    state.expires = expires
    if (token.refresh_token !== undefined) state.refresh = token.refresh_token
    return token.access_token as string
  } catch {
    throw new Error('Email OAuth token refresh failed.')
  }
}

export function oauthAccess(config: OAuth) {
  const key = JSON.stringify(config)
  if (session?.key !== key) session = { key, refresh: config.refresh, expires: 0 }
  const state = session
  if (state.access && state.expires > Date.now()) return Promise.resolve(state.access)
  return state.pending ??= refreshOAuth(config, state).finally(() => { state.pending = undefined })
}

export function invalidateOAuth(config: OAuth, token: string) {
  if (session?.key === JSON.stringify(config) && session.access === token) session.expires = 0
}
