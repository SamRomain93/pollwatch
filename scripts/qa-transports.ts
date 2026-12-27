// Disposable protocol fixtures: no account, live host, DNS lookup or stored credential.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer as httpsServer } from 'node:https'
import { createServer, type Server, type Socket } from 'node:net'
import { createSecureContext, setDefaultCACertificates, TLSSocket } from 'node:tls'
import { once } from 'node:events'
import { sendSmtp } from '../src/lib/notify/smtp'
import { smsTransport } from '../src/lib/notify/sms-api'
import { prepareApi, readAccepted } from '../src/lib/notify/api'

const host = '127.0.0.1'
const from = { email: 'sender@example.test', name: 'Example Team' }
const to = 'one@example.test'
const message = { to, subject: 'Example shift', text: 'One & two', html: '<p>Example</p>' }
const servers: Server[] = []
const sockets = new Set<Socket>()
async function listen(server: Server) {
  servers.push(server)
  server.on('connection', socket => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })
  server.listen(0, host)
  await once(server, 'listening')
  const address = server.address()
  assert(address && typeof address === 'object')
  return address.port
}

async function exercise(key: Buffer, cert: Buffer) {
  // In this process only, trust the ephemeral loopback certificate and nothing else.
  setDefaultCACertificates([cert.toString()])
  const secureContext = createSecureContext({ key, cert })
  let authenticated = false, data = false, received = ''
  const server = createServer(socket => {
    function attach(stream: Socket, secure: boolean) {
      let buffer = ''
      const read = (chunk: Buffer) => {
        buffer += chunk.toString()
        while (buffer.includes('\r\n')) {
          const line = buffer.slice(0, buffer.indexOf('\r\n'))
          buffer = buffer.slice(line.length + 2)
          if (data) {
            if (line === '.') { data = false; stream.write('250 accepted\r\n') }
            else received += line + '\n'
          } else if (/^EHLO /.test(line)) stream.write(`250-fixture\r\n250 ${secure ? 'AUTH PLAIN' : 'STARTTLS'}\r\n`)
          else if (line === 'STARTTLS' && !secure) {
            stream.off('data', read)
            stream.write('220 upgrade\r\n')
            attach(new TLSSocket(stream, { secureContext, isServer: true }), true)
            return
          } else if (secure && line === 'AUTH PLAIN ' + Buffer.from('\0fixture\0sample').toString('base64')) {
            authenticated = true
            stream.write('235 ok\r\n')
          } else if (authenticated && ["MAIL FROM:<" + from.email + ">", `RCPT TO:<${to}>`].includes(line)) stream.write('250 ok\r\n')
          else if (authenticated && line === 'DATA') { data = true; stream.write('354 continue\r\n') }
          else if (line === 'QUIT') stream.end('221 bye\r\n')
          else stream.end('500 unexpected request\r\n')
        }
      }
      stream.on('data', read)
    }
    attach(socket, false)
    socket.write('220 fixture\r\n')
  })
  Object.assign(process.env, { SMTP_HOST: host, SMTP_PORT: String(await listen(server)), SMTP_USER: 'fixture', SMTP_PASSWORD: 'sample' })
  const sent = await sendSmtp({ ...message, attachments: [{ name: 'roster.csv', content: 'Fictional' }] }, { from, replyTo: from.email })
  assert(sent.ok && sent.id && authenticated && received.includes('Subject: Example shift') && received.includes('roster.csv'), 'Local SMTP handshake or MIME mismatch')

  const api = httpsServer({ key, cert }, async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk
    const sms = new URLSearchParams(raw)
    const valid = req.method === 'POST' && (req.url === '/sms'
      ? req.headers['x-test-key'] === 'sms-fixture' && sms.get('Body') === 'One & two Reply STOP to opt out.' && sms.get('To') === '+12025550174'
      : req.url === '/email' && req.headers.authorization === 'Bearer example-key' && JSON.parse(raw).recipient === to)
    res.writeHead(valid ? 202 : 400, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ result: { ok: valid, id: req.url === '/sms' ? 'sms.1' : 'mail.1' } }))
  })
  const origin = `https://${host}:${await listen(api)}`
  const acceptance = { idPath: 'result.id', successPath: 'result.ok', successValue: true }
  Object.assign(process.env, {
    EMAIL_API_URL: origin + '/email', EMAIL_API_KEY: 'example-key',
    EMAIL_API_CONFIG: JSON.stringify({ ...acceptance, body: { recipient: '{{to}}', title: '{{subject}}', message: '{{text}}' } }),
    SMS_FROM: '+12025550160', SMS_STOP_WEBHOOK_SECRET: 'local-fixture-never-use-in-production',
    SMS_API_URL: origin + '/sms', SMS_API_KEY: 'sms-fixture', SMS_API_CONFIG: JSON.stringify({
      ...acceptance, format: 'form', auth: { header: 'X-Test-Key' }, fields: { from: 'From', to: 'To', text: 'Body' },
    }),
  })
  const mail = prepareApi('api', message, from, from.email)
  const sms = smsTransport()
  assert(mail.ok && sms && mail.url === origin + '/email' && sms.url === origin + '/sms')
  async function submit(url: string, headers: Record<string, string>, body: BodyInit) {
    const response = await fetch(url, { headers, body, method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000) })
    assert.equal(response.status, 202)
    return response
  }
  assert.deepEqual(await readAccepted(await submit(mail.url, mail.headers, mail.body), mail.settings), { ok: true, id: 'mail.1' })
  assert.deepEqual(await readAccepted(await submit(sms.url, sms.headers, sms.body('+12025550174', message.text)), sms.acceptance), { ok: true, id: 'sms.1' })
  console.log('Loopback only: authenticated SMTP STARTTLS with attachment, HTTPS JSON mail and form SMS with receipt checks passed.')
}

async function main() {
  const dir = mkdtempSync(join(tmpdir(), 'pw-local-'))
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost',
      '-addext', `subjectAltName=IP:${host}`, '-keyout', 'key', '-out', 'cert'], { cwd: dir, stdio: 'ignore' })
    await exercise(readFileSync(join(dir, 'key')), readFileSync(join(dir, 'cert')))
  } finally {
    for (const socket of sockets) socket.destroy()
    for (const server of servers) server.close()
    rmSync(dir, { recursive: true, force: true })
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
