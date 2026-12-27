import { afterEach, expect, it, vi } from 'vitest'
import { emailSetup, sendEmail } from '../notify/email'
import { buildMailMap, initialMap } from './email-map'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})
function useSettings(settings: string) {
  vi.stubEnv('EMAIL_PROVIDER', 'api')
  vi.stubEnv('EMAIL_FROM', 'mail@example.test')
  vi.stubEnv('EMAIL_API_URL', 'https://mail.example.test/send')
  vi.stubEnv('EMAIL_API_KEY', 'fixture-only')
  vi.stubEnv('EMAIL_API_CONFIG', settings)
}
it('the no-code mapping produces the nested provider request, with a recipient array', async () => {
  const config = buildMailMap({
    ...initialMap,
    auth: 'header',
    keyName: 'X-Mail',
    to: 'recipients.0.email',
    fromEmail: 'sender.mailbox',
    fromName: 'sender.name',
    replyTo: '',
    text: 'copy.plain',
    html: 'copy.html',
    idPath: 'messages.0.id',
  })
  useSettings(config)
  const post = vi.fn().mockResolvedValue(Response.json({ messages: [{ id: 'message-1' }] }))
  vi.stubGlobal('fetch', post)
  expect(emailSetup()).toMatchObject({ ok: true, attachments: false })
  expect(post).not.toHaveBeenCalled()
  expect(
    await sendEmail({
      to: 'sample@example.test',
      text: 'Hello',
      subject: 'Check',
      html: '<p>Hello</p>',
    }),
  ).toEqual({ ok: true, id: 'message-1' })
  const req = post.mock.calls[0][1]
  expect(req.headers['X-Mail']).toBe('fixture-only')
  expect(JSON.parse(req.body)).toMatchObject({
    recipients: [{ email: 'sample@example.test' }],
    sender: { mailbox: 'mail@example.test' },
    copy: { plain: 'Hello', html: '<p>Hello</p>' },
  })
})
it.each(['json', 'form', 'multipart'] as const)(
  'generates validated %s settings without a credential',
  (format) => {
    const config = buildMailMap({ ...initialMap, format, auth: 'field', keyName: 'key' })
    useSettings(config)
    expect(emailSetup().ok).toBe(true)
    expect(config).not.toContain('fixture-only')
  },
)
it('prevents field collisions, unsafe field paths and incompatible options', () => {
  for (const change of [
    { to: '' },
    { text: '', html: '' },
    { to: 'subject' },
    { to: 'subject.addr' },
    { html: 'copy.1.value' },
    { fromName: '__proto__.field' },
    { replyTo: 'a.constructor.name' },
    { auth: 'header' as const, keyName: 'Host' },
    { auth: 'field' as const, keyName: 'to' },
    { format: 'form' as const, to: 'contacts.0.email' },
    { to: 'x.0', text: 'x.name' },
  ]) {
    expect(() => buildMailMap({ ...initialMap, ...change })).toThrow()
  }
})
// Unit tests exercise transport only; storage failures and suppression have their own suite.
vi.mock('../notify/delivery-store', () => ({ isEmailSuppressed: async () => false }))

it.each(['oauth2', 'hmac'] as const)('generates the %s authentication mode without credential fields', (type) => {
  const input = { ...initialMap, auth: type, keyName: '' }
  expect(JSON.parse(buildMailMap(input)).auth).toEqual({ type })
})
