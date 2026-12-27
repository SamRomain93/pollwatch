import { z } from 'zod'
import { authenticBody, freshTimestamp, readLimited, signingSecret } from './adapters'

const eventId = z.string().regex(/^[!-~]{1,200}$/)
const receipt = z.string().regex(/^[\x20-\x7e]{1,256}$/).refine((value) => value.trim() === value && !['.', '..'].includes(value))
export const isDeliveryReceipt = (value: unknown): value is string => receipt.safeParse(value).success
export const CC_POLL_SOURCE = '@campaign-commander'
const sourceName = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/)
export const mailbox = /^[^\s<>"(),;:\\@]+@[^\s<>"(),;:\\@]+\.[^\s<>"(),;:\\@]+$/
export const canonicalEmail = (email: string) => email.toLowerCase()
export const e164 = z.string().regex(/^\+[1-9][0-9]{7,14}$/)
export const validStatus = z.enum(['deferred', 'delivered', 'bounced', 'complained'])
const mailEvent = z.strictObject({
  source: sourceName, eventId, messageId: receipt,
  recipient: z.string().max(254).regex(mailbox).refine((email) => !/[\x00-\x1f\x7f]/.test(email)).transform(canonicalEmail), status: validStatus,
})
const stopEvent = z.strictObject({ eventId, from: e164, to: e164, action: z.literal('STOP') })
export type MailEvent = z.output<typeof mailEvent>
export type StopEvent = z.output<typeof stopEvent>

export function mailDeliveryConfig():
  | { mode: 'off' }
  | { mode: 'invalid' }
  | { mode: 'on'; source: string; secret: string } {
  const source = process.env.EMAIL_DELIVERY_SOURCE
  const raw = process.env.EMAIL_DELIVERY_WEBHOOK_SECRET
  if (!source && !raw) return { mode: 'off' }
  const secret = signingSecret(raw)
  if (!source || !sourceName.safeParse(source).success || !secret || secret === process.env.EMAIL_API_SIGNING_SECRET)
    return { mode: 'invalid' }
  return { mode: 'on', source, secret }
}

export async function signedEvent<C extends 'mail' | 'sms'>(request: Request, channel: C, secret: string) {
  if (new URL(request.url).protocol !== 'https:') return { ok: false as const, status: 400 }
  const type = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  const encoding = request.headers.get('content-encoding')?.trim().toLowerCase()
  if (type !== 'application/json' || (encoding && encoding !== 'identity'))
    return { ok: false as const, status: 415 }
  if (!freshTimestamp(request.headers.get('x-pw-timestamp') ?? '') ||
      !/^v1=[0-9a-f]{64}$/.test(request.headers.get('x-pw-signature') ?? ''))
    return { ok: false as const, status: 401 }
  let body: Buffer
  try {
    body = await readLimited(request, 32 * 1024, AbortSignal.timeout(8_000))
  } catch (error) {
    return { ok: false as const, status: error instanceof RangeError ? 413 : 400 }
  }
  if (!authenticBody(channel === 'mail' ? 'pw-mail-event-v1' : 'pw-sms-event-v1', secret, request.headers, body))
    return { ok: false as const, status: 401 }
  try {
    const decoded: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body))
    const event = (channel === 'mail' ? mailEvent : stopEvent).safeParse(decoded)
    if (event.success)
      return { ok: true as const, event: event.data as C extends 'mail' ? MailEvent : StopEvent }
  } catch {
    // Never echo the request or its parsing errors.
  }
  return { ok: false as const, status: 400 }
}

export function callbackResponse(status: number) {
  return Response.json({ ok: status === 200 }, { status, headers: { 'Cache-Control': 'no-store' } })
}
