// Trusted server configuration shared by the real sender and offline dry run.
// No templates or extra recipients. Reminders always include the opt-out text.
import { z } from 'zod'
import { finalHttps, signingSecret, tlsEnabled } from './adapters'
import { e164 } from './delivery'

const field = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/)
  .refine(value => !/^(constructor|prototype)$/i.test(value))
const header = field.refine(value => !/^(accept|host|connection|content-.*|transfer-encoding|cookie|set-cookie|proxy-.*|forwarded|x-forwarded-.*|x-real-ip|upgrade|te|trailer|expect)$/i.test(value))
const path = z.string().max(128).regex(/^[\w:-]+(?:\.[\w:-]+)*$/)
const mapping = z.strictObject({
  format: z.enum(['json', 'form']).default('json'),
  auth: z.union([
    z.strictObject({ username: z.string().regex(/^[\w.@+-]{1,128}$/) }),
    z.strictObject({ header, prefix: z.string().max(64).regex(/^[\x20-\x7e]*$/).optional() }),
  ]).optional(),
  fields: z.strictObject({ from: field, to: field, text: field })
    .default({ from: 'from', to: 'to', text: 'text' }),
  idPath: path.default('id'),
  successPath: path.optional(),
  successValue: z.union([z.boolean(), z.number(), z.string()]).optional(),
})

export function smsStopConfig() {
  const sender = e164.safeParse(process.env.SMS_FROM)
  const secret = signingSecret(process.env.SMS_STOP_WEBHOOK_SECRET)
  if (!sender.success || !secret || secret === process.env.SMS_API_KEY?.trim() ||
      secret === process.env.EMAIL_API_SIGNING_SECRET || secret === process.env.EMAIL_DELIVERY_WEBHOOK_SECRET) return
  return { sender: sender.data, secret }
}

export function smsTransport() {
  try {
    const url = finalHttps(process.env.SMS_API_URL?.trim())
    const key = process.env.SMS_API_KEY?.trim()
    const config = smsStopConfig()
    if (!tlsEnabled() || !url || !config || !key || !/^[\x21-\x7e]{1,4096}$/.test(key)) return
    const raw = process.env.SMS_API_CONFIG?.trim()
    if (raw && raw.length > 4096) return
    const settings = mapping.parse(raw ? JSON.parse(raw) : {})
    const { auth, fields, format, successPath, successValue, idPath } = settings
    if ((successPath === undefined) !== (successValue === undefined) ||
        new Set(Object.values(fields).map(name => name.toLowerCase())).size !== 3) return
    if (!auth && !/^[A-Za-z0-9._~+\/-]+=*$/.test(key)) return
    const form = format === 'form'
    const authorization: Record<string, string> = !auth ? { Authorization: `Bearer ${key}` }
      : 'username' in auth ? { Authorization: `Basic ${Buffer.from(`${auth.username}:${key}`).toString('base64')}` }
      : { [auth.header]: `${auth.prefix ?? ''}${key}` }
    const headers = { ...authorization, 'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json', Accept: 'application/json' }
    return {
      url, format, headers, acceptance: { idPath, successPath, successValue },
      body(to: string, text: string) {
        const values = { [fields.from]: config.sender, [fields.to]: to, [fields.text]: `${text.trim()} Reply STOP to opt out.` }
        return form ? new URLSearchParams(values).toString() : JSON.stringify(values)
      },
    }
  } catch { return undefined } // Never echo provider input or credentials.
}
