// Server-side only. Configuration is trusted deployment input, never a request
// field. Map values, not source strings: a recipient cannot add JSON fields.
import { z } from 'zod'
import { finalHttps, oauthConfig, readLimited, signingSecret } from './adapters'
import { isDeliveryReceipt } from './delivery'
import type { EmailMessage, SendResult } from './email'

export const apiProviders = ['sendgrid', 'postmark', 'brevo', 'mailgun', 'api'] as const
export type ApiProvider = (typeof apiProviders)[number]
export function isApiProvider(value?: string): value is ApiProvider {
  return apiProviders.some((p) => p === value)
}

const line = z.string().regex(/^[\x20-\x7e]*$/)
const header = z
  .string()
  .regex(/^[a-z0-9_-]+$/i)
  .refine(
    (value) =>
      !/^(host|connection|content-length|content-type|transfer-encoding|cookie|set-cookie|proxy-authorization|upgrade|x-pw-timestamp|x-pw-signature|__proto__|constructor|prototype)$/i.test(
        value,
      ),
  )
const field = z
  .string()
  .regex(/^[\w.:-]+$/)
  .refine((value) => !['__proto__', 'constructor', 'prototype'].includes(value))
const mapping = z.record(z.string(), z.unknown())
const schema = z.strictObject({
  format: z.enum(['json', 'form', 'multipart']).optional(),
  auth: z
    .union([
      z.strictObject({ header, prefix: line.optional() }),
      z.strictObject({ username: z.string().regex(/^[\w.@+-]+$/) }),
      z.strictObject({ field }),
      z.strictObject({ type: z.enum(['oauth2', 'hmac']) }),
    ])
    .optional(),
  headers: z.record(header, line).optional(),
  body: mapping.optional(),
  attachment: mapping.optional(),
  fileField: field.optional(),
  idPath: field.optional(),
  idHeader: header.optional(),
  successPath: field.optional(),
  successValue: z.union([z.boolean(), z.number(), z.string()]).optional(),
})
type Settings = z.infer<typeof schema>
const defaultFields = {
  fromEmail: '{{fromEmail}}',
  fromName: '{{fromName}}',
  replyTo: '{{replyTo}}',
  to: '{{to}}',
  toName: '{{toName}}',
  subject: '{{subject}}',
  text: '{{text}}',
  html: '{{html}}',
}
const defaultJson = { ...defaultFields, attachments: '{{attachments}}' }
const defaultFile = { filename: '{{filename}}', content: '{{base64}}', type: '{{mime}}' }
const sender = { email: '{{fromEmail}}', name: '{{fromName}}' }
const recipient = { email: '{{to}}' }
const reply = { email: '{{replyTo}}' }
const profiles = {
  sendgrid: {
    url: 'https://api.sendgrid.com/v3/mail/send',
    settings: {
      idHeader: 'x-message-id',
      body: {
        personalizations: [{ to: [recipient] }],
        from: sender,
        reply_to: reply,
        subject: '{{subject}}',
        content: [
          { type: 'text/plain', value: '{{text}}' },
          { type: 'text/html', value: '{{html}}' },
        ],
        attachments: '{{attachments}}',
      },
    },
  },
  postmark: {
    url: 'https://api.postmarkapp.com/email',
    settings: {
      auth: { header: 'X-Postmark-Server-Token' },
      successPath: 'ErrorCode',
      successValue: 0,
      idPath: 'MessageID',
      body: {
        From: '{{from}}',
        To: '{{to}}',
        ReplyTo: '{{replyTo}}',
        Subject: '{{subject}}',
        TextBody: '{{text}}',
        HtmlBody: '{{html}}',
        Attachments: '{{attachments}}',
      },
      attachment: { Name: '{{filename}}', Content: '{{base64}}', ContentType: '{{mime}}' },
    },
  },
  brevo: {
    url: 'https://api.brevo.com/v3/smtp/email',
    settings: {
      auth: { header: 'api-key' },
      idPath: 'messageId',
      body: {
        sender,
        to: [recipient],
        replyTo: reply,
        subject: '{{subject}}',
        htmlContent: '{{html}}',
        textContent: '{{text}}',
        attachment: '{{attachments}}',
      },
      attachment: { name: '{{filename}}', content: '{{base64}}' },
    },
  },
} satisfies Record<string, { url: string; settings: Settings }>

class ConfigError extends Error {}
function fail(reason = 'Check EMAIL_API_CONFIG against docs/email.md.'): never {
  throw new ConfigError(reason)
}
function select(provider: ApiProvider): { url: string; settings: Settings } {
  if (provider === 'mailgun') {
    const domain = process.env.MAILGUN_DOMAIN?.trim() || ''
    const region = process.env.MAILGUN_REGION?.trim().toLowerCase() || 'us'
    if (
      !z.hostname().safeParse(domain).success ||
      !domain.includes('.') ||
      !['us', 'eu'].includes(region)
    )
      fail('Check MAILGUN_DOMAIN and MAILGUN_REGION (us or eu).')
    return {
      url: `https://api.${region === 'eu' ? 'eu.' : ''}mailgun.net/v3/${domain}/messages`,
      settings: {
        format: 'multipart',
        fileField: 'attachment',
        auth: { username: 'api' },
        idPath: 'id',
        body: {
          from: '{{from}}',
          to: '{{to}}',
          'h:Reply-To': '{{replyTo}}',
          subject: '{{subject}}',
          html: '{{html}}',
          text: '{{text}}',
        },
      },
    }
  }
  if (provider !== 'api') return profiles[provider]
  const url = finalHttps(process.env.EMAIL_API_URL?.trim())
  if (!url)
    fail('Set EMAIL_API_URL to the final HTTPS endpoint without credentials or a fragment.')
  const json = process.env.EMAIL_API_CONFIG?.trim()
  const settings = schema.parse(json ? JSON.parse(json) : {})
  if (
    (settings.successPath !== undefined) !== (settings.successValue !== undefined) ||
    (settings.idHeader && settings.idPath)
  )
    fail()
  return { url, settings }
}

function render(
  template: unknown,
  values: Record<string, unknown>,
  used: Set<string>,
  depth = 0,
): unknown {
  if (depth > 20) fail()
  if (Array.isArray(template)) return template.map((v) => render(v, values, used, depth + 1))
  if (template && typeof template === 'object')
    return Object.fromEntries(
      Object.entries(template).map(([k, v]) => [k, render(v, values, used, depth + 1)]),
    )
  if (typeof template !== 'string' || (!template.includes('{{') && !template.includes('}}')))
    return template
  const name = /^\{\{(\w+)\}\}$/.exec(template)?.[1]
  if (!name || !Object.hasOwn(values, name))
    fail('Use complete placeholder values from docs/email.md.')
  used.add(name)
  return values[name]
}

function mime(name: string) {
  return /\.csv$/i.test(name)
    ? 'text/csv'
    : /\.json$/i.test(name)
      ? 'application/json'
      : 'text/plain'
}
function fileData(file: { name: string; content: string }, settings: Settings) {
  const used = new Set<string>()
  const value = render(
    settings.attachment ?? defaultFile,
    {
      filename: file.name,
      base64: Buffer.from(file.content, 'utf8').toString('base64'),
      mime: mime(file.name),
    },
    used,
  )
  if (!used.has('filename') || !used.has('base64'))
    fail('The attachment mapping needs {{filename}} and {{base64}}.')
  return value
}
function prepare(
  provider: ApiProvider,
  msg: EmailMessage,
  from: { email: string; name: string },
  replyTo: string,
) {
  const { url, settings } = select(provider)
  const {
    format = 'json',
    auth = { header: 'Authorization', prefix: 'Bearer ' },
    fileField,
  } = settings
  const headers: Record<string, string> = { Accept: 'application/json', ...settings.headers }
  const hasHeader = (name: string) => Object.keys(headers).some((k) => k.toLowerCase() === name.toLowerCase())
  const files = msg.attachments ?? []
  const attached = files.length > 0
  const used = new Set<string>()
  const fields = render(
    settings.body ?? (format === 'json' ? defaultJson : defaultFields),
    {
      to: msg.to,
      toName: msg.toName ?? '',
      subject: msg.subject,
      text: msg.text,
      html: msg.html,
      replyTo,
      fromEmail: from.email,
      fromName: from.name,
      from: `${from.name} <${from.email}>`,
      attachments: attached ? files.map((f) => fileData(f, settings)) : undefined,
    },
    used,
  ) as Record<string, unknown>
  if (!used.has('to') || !used.has('subject') || (!used.has('text') && !used.has('html')))
    fail('Map {{to}}, {{subject}} and {{text}} or {{html}} in the body.')
  if (used.has('attachments') && format !== 'json') fail()
  if (settings.attachment && !used.has('attachments')) fail()
  if (settings.attachment && !attached) fileData({ name: 'check.csv', content: '' }, settings)
  if (fileField && (format !== 'multipart' || Object.hasOwn(fields, fileField))) fail()
  const attachments = used.has('attachments') || !!fileField
  if (attached && !attachments)
    fail('Email does not map attachments. Configure attachments before sending files.')
  let oauth: ReturnType<typeof oauthConfig>
  let signer: string | undefined
  if ('type' in auth) {
    if (hasHeader('Authorization')) fail()
    if (auth.type === 'oauth2') {
      oauth = oauthConfig()
      if (!oauth) fail('Check the server EMAIL_OAUTH_* settings in docs/email.md.')
    } else {
      if (format === 'multipart') fail('Signed mail requires JSON or a URL-encoded form.')
      signer = signingSecret(process.env.EMAIL_API_SIGNING_SECRET)
      if (!signer) fail('Set EMAIL_API_SIGNING_SECRET on the server (see docs/email.md).')
    }
  } else {
    const key = process.env.EMAIL_API_KEY?.trim()
    if (!key || !/^[\x20-\x7e]+$/.test(key)) fail('Set EMAIL_API_KEY on the server.')
    if ('field' in auth) {
      if (Object.hasOwn(fields, auth.field) || auth.field === fileField) fail()
      fields[auth.field] = key
    } else {
      const name = 'username' in auth ? 'Authorization' : auth.header
      if (hasHeader(name)) fail()
      headers[name] = 'username' in auth
        ? `Basic ${Buffer.from(`${auth.username}:${key}`).toString('base64')}`
        : (auth.prefix ?? '') + key
    }
  }
  let body: string | FormData
  if (format === 'json') {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(fields)
  } else {
    const form = format === 'form' ? new URLSearchParams() : new FormData()
    for (const [field, value] of Object.entries(fields)) {
      if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean')
        fail('Form requests require flat fields.')
      form.append(field, String(value))
    }
    if (form instanceof FormData) {
      if (fileField)
        for (const file of files)
          form.append(fileField, new Blob([file.content], { type: mime(file.name) }), file.name)
      body = form
    } else {
      headers['Content-Type'] = 'application/x-www-form-urlencoded'
      body = form.toString()
    }
  }
  return { url, settings, headers, body, attachments, oauth, signer }
}

export function prepareApi(...args: Parameters<typeof prepare>) {
  try {
    return { ok: true as const, ...prepare(...args) }
  } catch (error) {
    // Never include raw JSON, a provider URL, header or response in diagnostics.
    return {
      ok: false as const,
      error:
        error instanceof ConfigError
          ? error.message
          : 'Invalid EMAIL_API_CONFIG. See docs/email.md.',
    }
  }
}
function path(data: unknown, key: string) {
  for (const part of key.split('.')) {
    if (!data || typeof data !== 'object' || !Object.hasOwn(data, part)) return undefined
    data = (data as Record<string, unknown>)[part]
  }
  return data
}
export async function readAccepted(response: Response, settings: Settings): Promise<SendResult> {
  let data: unknown
  if (settings.successPath || settings.idPath) {
    try {
      data = JSON.parse((await readLimited(response)).toString('utf8'))
    } catch {
      data = undefined
    }
  } else await response.body?.cancel().catch(() => {})
  if (settings.successPath && path(data, settings.successPath) !== settings.successValue)
    return { ok: false, error: 'Email provider did not confirm acceptance.' }
  const id = settings.idHeader
    ? response.headers.get(settings.idHeader)
    : settings.idPath
      ? path(data, settings.idPath)
      : undefined
  if ((typeof id === 'string' || Number.isSafeInteger(id)) && isDeliveryReceipt(String(id)))
    return { ok: true, id: String(id) }
  return { ok: true }
}
