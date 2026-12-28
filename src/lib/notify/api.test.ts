import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ORG } from '../config'
import { emailSetup, sendEmail, confirmationStatus, getCampaignCommanderStatus } from './email'

const key = 'fixture-only'
const to = 'team@example.test'
const from = 'mail@example.test'
const reply = 'desk@example.test'
const msg = {
  to,
  toName: 'Office',
  subject: 'Friday "A"',
  text: 'One & two = {{from}}\nnext',
  html: '<p>test</p>',
}
const file = { name: 'schedule.csv', content: 'café,001' }
const attached = { ...msg, attachments: [file] }
const encoded = Buffer.from(file.content).toString('base64')
const url = 'https://mail.example.test/v1/send'
const fetcher = vi.fn<typeof fetch>()
const custom = {
  body: {
    mail: {
      recipients: [{ address: '{{to}}', name: '{{toName}}' }],
      from: '{{fromEmail}}',
      reply: '{{replyTo}}',
      topic: '{{subject}}',
      copy: '{{text}}',
      html: '{{html}}',
      files: '{{attachments}}',
    },
    track: false,
  },
  auth: { header: 'X-Key' },
  headers: { 'X-Version': '2' },
  attachment: { file: '{{filename}}', data: '{{base64}}' },
  idPath: 'result.0.id',
  successPath: 'accepted',
  successValue: true,
}
function config(value: unknown) {
  vi.stubEnv('EMAIL_API_CONFIG', JSON.stringify(value))
}
function request() {
  const [target, init] = fetcher.mock.calls[0]
  expect(init).toMatchObject({ method: 'POST', redirect: 'error', cache: 'no-store' })
  return { target, headers: new Headers(init?.headers), body: init?.body }
}
beforeEach(() => {
  fetcher.mockReset()
  vi.stubGlobal('fetch', fetcher)
  vi.stubEnv('EMAIL_PROVIDER', 'api')
  vi.stubEnv('EMAIL_FROM', from)
  vi.stubEnv('EMAIL_REPLY_TO', reply)
  vi.stubEnv('EMAIL_API_KEY', key)
  vi.stubEnv('EMAIL_API_URL', url)
  vi.stubEnv('EMAIL_API_CONFIG', undefined)
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('uses a simple authenticated JSON relay by default and does not contact it on validation', async () => {
  expect(emailSetup()).toMatchObject({ provider: 'api', ok: true, attachments: true })
  expect(fetcher).not.toHaveBeenCalled()
  fetcher.mockResolvedValueOnce(new Response(null, { status: 202 }))
  expect(await sendEmail(msg)).toEqual({ ok: true })
  const r = request()
  expect(r.target).toBe(url)
  expect(r.headers.get('authorization')).toBe('Bearer ' + key)
  expect(JSON.parse(String(r.body))).toEqual({
    ...msg,
    fromEmail: from,
    fromName: ORG.name,
    replyTo: reply,
  })
})
it('maps nested JSON and file bytes once without turning message content into template code', async () => {
  config(custom)
  fetcher.mockResolvedValueOnce(Response.json({ accepted: true, result: [{ id: 51 }] }))
  expect(await sendEmail(attached)).toEqual({ ok: true, id: '51' })
  const r = request()
  expect(r.headers.get('x-key')).toBe(key)
  expect(r.headers.get('x-version')).toBe('2')
  expect(r.headers.has('authorization')).toBe(false)
  expect(JSON.parse(String(r.body))).toEqual({
    mail: {
      recipients: [{ address: to, name: 'Office' }],
      from,
      reply,
      topic: msg.subject,
      copy: msg.text,
      html: msg.html,
      files: [{ file: file.name, data: encoded }],
    },
    track: false,
  })
})
it.each(['form', 'multipart'])('uses flat default %s fields without losing attachments', async (format) => {
  config({ format, auth: { header: 'X-Key' } })
  expect(emailSetup()).toMatchObject({ ok: true, attachments: false })
  expect((await sendEmail(attached)).ok).toBe(false)
  expect(fetcher).not.toHaveBeenCalled()
  fetcher.mockResolvedValueOnce(new Response(null, { status: 202 }))
  expect(await sendEmail(msg)).toEqual({ ok: true })
  const { headers, body } = request()
  expect(headers.get('X-Key')).toBe(key)
  const fields = body instanceof FormData ? body : new URLSearchParams(String(body))
  expect(fields.get('to')).toBe(to)
  expect(fields.get('fromEmail')).toBe(from)
  expect(fields.get('text')).toBe(msg.text)
  expect(fields.get('subject')).toBe(msg.subject)
  expect(fields.has('attachments')).toBe(false)
})

it('keeps default multipart message fields when a file part is configured', async () => {
  config({ format: 'multipart', fileField: 'upload' })
  expect(emailSetup()).toMatchObject({ ok: true, attachments: true })
  fetcher.mockResolvedValueOnce(new Response(null, { status: 202 }))
  expect(await sendEmail(attached)).toEqual({ ok: true })
  const form = request().body as FormData
  expect(form.get('to')).toBe(to)
  expect(await (form.get('upload') as File).text()).toBe(file.content)
})

it('sends URL-encoded fields with basic authentication, no silent loss of files', async () => {
  config({
    format: 'form',
    auth: { username: 'api' },
    body: { rcpt: '{{to}}', subject: '{{subject}}', text: '{{text}}', sender: '{{from}}' },
    idHeader: 'X-Receipt',
  })
  expect(emailSetup()).toMatchObject({ ok: true, attachments: false })
  expect((await sendEmail(attached)).ok).toBe(false)
  expect(fetcher).not.toHaveBeenCalled()
  fetcher.mockResolvedValueOnce(
    new Response(null, { status: 204, headers: { 'X-Receipt': 'ref-32' } }),
  )
  expect(await sendEmail(msg)).toEqual({ ok: true, id: 'ref-32' })
  const r = request()
  expect(r.headers.get('authorization')).toBe(
    'Basic ' + Buffer.from('api:' + key).toString('base64'),
  )
  expect(r.headers.get('content-type')).toContain('application/x-www-form-urlencoded')
  expect(Object.fromEntries(new URLSearchParams(String(r.body)))).toEqual({
    rcpt: to,
    subject: msg.subject,
    text: msg.text,
    sender: `${ORG.name} <${from}>`,
  })
})
it('supports an API key field for mail systems without header auth', async () => {
  config({
    auth: { field: 'access_key' },
    body: { recipient: '{{to}}', title: '{{subject}}', body: '{{html}}' },
  })
  fetcher.mockResolvedValueOnce(new Response(null, { status: 202 }))
  expect((await sendEmail(msg)).ok).toBe(true)
  const r = request()
  expect(r.headers.has('authorization')).toBe(false)
  expect(JSON.parse(String(r.body)).access_key).toBe(key)
})
it('posts SendGrid content and consumes an empty 202 with receipt header', async () => {
  vi.stubEnv('EMAIL_PROVIDER', 'sendgrid')
  fetcher.mockResolvedValueOnce(
    new Response(null, { status: 202, headers: { 'x-message-id': 'sg-1' } }),
  )
  expect(await sendEmail(attached)).toEqual({ ok: true, id: 'sg-1' })
  const r = request()
  expect(r.target).toBe('https://api.sendgrid.com/v3/mail/send')
  expect(r.headers.get('authorization')).toBe('Bearer ' + key)
  expect(JSON.parse(String(r.body))).toMatchObject({
    personalizations: [{ to: [{ email: to }] }],
    from: { email: from, name: ORG.name },
    reply_to: { email: reply },
    subject: msg.subject,
    content: [
      { type: 'text/plain', value: msg.text },
      { type: 'text/html', value: msg.html },
    ],
    attachments: [{ filename: file.name, content: encoded, type: 'text/csv' }],
  })
})
it('posts Postmark mail, checks ErrorCode even on 2xx', async () => {
  vi.stubEnv('EMAIL_PROVIDER', 'postmark')
  fetcher
    .mockResolvedValueOnce(Response.json({ ErrorCode: 0, MessageID: 'pm-1' }))
    .mockResolvedValueOnce(Response.json({ ErrorCode: 10, Message: key }))
  expect(await sendEmail(attached)).toEqual({ ok: true, id: 'pm-1' })
  const r = request()
  expect(r.target).toBe('https://api.postmarkapp.com/email')
  expect(r.headers.get('X-Postmark-Server-Token')).toBe(key)
  expect(JSON.parse(String(r.body))).toMatchObject({
    To: to,
    From: `${ORG.name} <${from}>`,
    ReplyTo: reply,
    Subject: msg.subject,
    TextBody: msg.text,
    HtmlBody: msg.html,
    Attachments: [{ Name: file.name, Content: encoded, ContentType: 'text/csv' }],
  })
  const result = await sendEmail(msg)
  expect(result.ok).toBe(false)
  expect(JSON.stringify(result)).not.toContain(key)
})
it('posts transactional Brevo fields', async () => {
  vi.stubEnv('EMAIL_PROVIDER', 'brevo')
  fetcher.mockResolvedValueOnce(Response.json({ messageId: 'event' }, { status: 201 }))
  expect(await sendEmail(attached)).toEqual({ ok: true, id: 'event' })
  const r = request()
  expect(r.target).toBe('https://api.brevo.com/v3/smtp/email')
  expect(r.headers.get('api-key')).toBe(key)
  expect(JSON.parse(String(r.body))).toMatchObject({
    sender: { email: from, name: ORG.name },
    to: [{ email: to }],
    replyTo: { email: reply },
    subject: msg.subject,
    textContent: msg.text,
    htmlContent: msg.html,
    attachment: [{ name: file.name, content: encoded }],
  })
})
it.each(['us', 'eu'])(
  'posts Mailgun %s multipart with actual file bytes and no hard-coded boundary',
  async (region) => {
    vi.stubEnv('EMAIL_PROVIDER', 'mailgun')
    vi.stubEnv('MAILGUN_DOMAIN', 'mg.example.test')
    vi.stubEnv('MAILGUN_REGION', region)
    fetcher.mockResolvedValueOnce(Response.json({ id: 'mg-1' }))
    expect(await sendEmail(attached)).toEqual({ ok: true, id: 'mg-1' })
    const r = request()
    expect(r.target).toBe(
      `https://api.${region === 'eu' ? 'eu.' : ''}mailgun.net/v3/mg.example.test/messages`,
    )
    expect(r.headers.get('authorization')).toBe(
      'Basic ' + Buffer.from('api:' + key).toString('base64'),
    )
    expect(r.headers.has('content-type')).toBe(false)
    const form = r.body as FormData
    expect(form.get('to')).toBe(to)
    expect(form.get('h:Reply-To')).toBe(reply)
    expect(form.get('text')).toBe(msg.text)
    const part = form.get('attachment') as File
    expect(part.name).toBe(file.name)
    expect(await part.text()).toBe(file.content)
  },
)
it.each([
  'http://example.test/mail',
  'https://user@example.test',
  'https://example.test/v1#foo',
  'not-a-url',
  '',
])('rejects a non-HTTPS or ambiguous URL (%s) before sending', async (target) => {
  vi.stubEnv('EMAIL_API_URL', target)
  expect(emailSetup().ok).toBe(false)
  expect((await sendEmail(msg)).ok).toBe(false)
  expect(fetcher).not.toHaveBeenCalled()
})
it.each(['EMAIL_FROM', 'EMAIL_API_KEY'])(
  'rejects missing %s without falling back',
  async (name) => {
    vi.stubEnv(name, '')
    vi.stubEnv('RESEND_API_KEY', 'other')
    expect((await sendEmail(msg)).ok).toBe(false)
    expect(fetcher).not.toHaveBeenCalled()
  },
)
it('blocks invalid mappings and header injection without disclosing configuration', async () => {
  for (const bad of [
    { body: { recipient: '{{to}}' } },
    { ...custom, typo: true },
    { ...custom, auth: { header: 'bad\nvalue' } },
    { ...custom, headers: { Host: 'not-here' } },
    { ...custom, body: { ...custom.body, oops: '{{unknown}}' } },
    { ...custom, attachment: { file: '{{filename}}' } },
    { ...custom, format: 'multipart' },
    { successPath: 'ok' },
    { auth: { field: 'to' } },
    { headers: { Accept: 'a\rb' } },
  ]) {
    config(bad)
    expect(emailSetup().ok).toBe(false)
    expect((await sendEmail(msg)).ok).toBe(false)
  }
  vi.stubEnv('EMAIL_API_CONFIG', '{invalid' + key)
  expect(JSON.stringify(emailSetup())).not.toContain(key)
  expect((await sendEmail(msg)).ok).toBe(false)
  vi.stubEnv('EMAIL_API_CONFIG', undefined)
  for (const bad of [
    { ...msg, to: to + ',other@example.test' },
    { ...msg, subject: 'x\nBcc: y' },
    { ...msg, toName: 'x\ny' },
  ])
    expect((await sendEmail(bad)).ok).toBe(false)
  expect(fetcher).not.toHaveBeenCalled()
  expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(key)
})
it('reports failure for missing or negative application acknowledgement and redacts rejections', async () => {
  config(custom)
  for (const response of [
    Response.json({ accepted: false, reason: key }),
    new Response(key, { status: 200 }),
    new Response(key, { status: 400 }),
  ]) {
    fetcher.mockResolvedValueOnce(response)
    const result = await sendEmail(msg)
    expect(result.ok).toBe(false)
    expect(JSON.stringify(result)).not.toContain(key)
  }
  fetcher.mockRejectedValueOnce(new Error(key))
  expect(JSON.stringify(await sendEmail(msg))).not.toContain(key)
  expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(key)
  expect(fetcher).toHaveBeenCalledTimes(4)
})
it('honors the caller retry cap and retries transient failures', async () => {
  fetcher
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(new Response(null, { status: 429 }))
    .mockResolvedValueOnce(new Response(null, { status: 202 }))
  expect((await sendEmail(msg, { maxAttempts: 1 })).ok).toBe(false)
  expect(fetcher).toHaveBeenCalledTimes(1)
  expect((await sendEmail(msg, { maxAttempts: 2 })).ok).toBe(true)
  expect(fetcher).toHaveBeenCalledTimes(3)
})
it('does not treat an accepted message as delivered or queue other systems for status polling', async () => {
  vi.stubEnv('CAMPAIGN_COMMANDER_TRANSACTIONAL_KEY', 'fixture-only')
  for (const provider of ['api', 'sendgrid', 'mailgun', 'postmark', 'brevo', 'resend']) {
    vi.stubEnv('EMAIL_PROVIDER', provider)
    expect(confirmationStatus('foreign-id')).toBe('accepted')
    expect((await getCampaignCommanderStatus('foreign-id')).ok).toBe(false)
  }
  expect(fetcher).not.toHaveBeenCalled()
  vi.stubEnv('EMAIL_PROVIDER', 'campaign-commander')
  expect(confirmationStatus('id')).toBe('queued')
  expect(confirmationStatus()).toBe('accepted')
})
// Unit tests exercise transport only; storage failures and suppression have their own suite.
vi.mock('./delivery-store', () => ({ isEmailSuppressed: async () => false }))
