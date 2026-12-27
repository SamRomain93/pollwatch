import 'server-only'

import { getPolicy, POLICY_KEY } from '@/lib/policy'
import { permitsCollection } from '@/lib/policy/model'
import { adapterTimeout } from './adapters'
import { readAccepted } from './api'
import { e164 } from './delivery'
import { smsTransport } from './sms-api'
export { smsStopConfig } from './sms-api'
import { canText } from './delivery-store'

export type SmsMessage = { volunteerId: string; to: string | null; body: string }
export type SmsResult = { ok: true; id?: string } | { ok: false; error: string; unknown?: true; skipped?: true }

export function smsEnabled(): boolean {
  return process.env.SMS_ENABLED === 'true'
}

export async function smsReminderPolicy() {
  if (!smsEnabled()) return null
  const policy = await getPolicy()
  return policy && permitsCollection(policy) && policy.fields.cellPhone !== 'hidden' && policy.smsConsent.trim()
    ? policy : null
}

/** Only accept international E.164 or the app's stored US digits. */
export function toE164(value: string | null): string | undefined {
  if (!value) return
  if (/^[0-9]{10}$/.test(value)) return `+1${value}`
  if (/^1[0-9]{10}$/.test(value)) return `+${value}`
  if (e164.safeParse(value).success) return value
}

export async function sendSms(message: SmsMessage): Promise<SmsResult> {
  if (!smsEnabled()) return { ok: false, error: 'SMS is disabled.' }
  const transport = smsTransport()
  if (!transport)
    return { ok: false, error: 'Check SMS API, sender and STOP settings in docs/delivery.md.' }
  const phone = toE164(message.to)
  if (!message.to || !phone || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(message.volunteerId) ||
      !message.body.trim() || message.body.length > 900)
    return { ok: false, error: 'Invalid SMS recipient or message.' }
  try {
    const policy = await smsReminderPolicy()
    if (!policy) return { ok: false, skipped: true, error: 'Current intake policy does not allow SMS reminders.' }
    if (!await canText(message.volunteerId, message.to, phone, { key: POLICY_KEY, revision: policy.revision }))
      return { ok: false, skipped: true, error: 'SMS policy changed, consent is absent, or the number opted out.' }
  } catch {
    return { ok: false, error: 'SMS consent check unavailable.' }
  }
  const unknown = { ok: false as const, unknown: true as const, error: 'SMS request failed; acceptance is unknown.' }
  try {
    const response = await fetch(transport.url, {
      method: 'POST', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(adapterTimeout),
      headers: transport.headers, body: transport.body(phone, message.body),
    })
    if (!response.ok) {
      void response.body?.cancel().catch(() => {})
      return response.status >= 500 ? unknown : { ok: false, error: `SMS adapter HTTP ${response.status}.` }
    }
    // A mapped success field must match exactly. A receipt remains optional.
    const result = await readAccepted(response, transport.acceptance)
    return result.ok ? result : unknown
  } catch {
    return unknown
  }
}
