import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, statSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'

const script = resolve('scripts/launch.sh')
it('prepares a new private install without printing keys, invoking Docker or overwriting settings', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'local-launch-'))
  const run = (...args: string[]) => spawnSync('sh', [script, ...args], { cwd, encoding: 'utf8' })
  const file = join(cwd, '.env.live')
  try {
    for (const bad of ['localhost', 'a..example', 'web.test;a', 'https://web.test', 'web.test:443', '127.0.0.1', '-bad.test', 'web.test\nmalformed']) {
      expect(run('prepare', bad, 'America/Denver').status).not.toBe(0)
    }
    for (const bad of ['../../etc/passwd','America/Unknown', 'America/Denver;exit', 'UTC\nmore', 'posixrules']) {
      expect(run('prepare', 'web.example.test', bad).status).not.toBe(0)
    }
    expect(existsSync(file)).toBe(false)
    const args = ['prepare', 'web.example.test', 'America/Denver']
    const task = run(...args)
    expect(task.status, task.stderr).toBe(0)
    const initial = readFileSync(file, 'utf8')
    expect(statSync(file).mode & 0o777).toBe(0o600)
    const settings = Object.fromEntries(initial.trim().split('\n').map(row => row.split('=')))
    expect(settings.PW_HOST).toBe('web.example.test')
    expect(settings.NEXT_PUBLIC_TIME_ZONE).toBe('America/Denver')
    expect(settings.ADMIN_MFA_REQUIRED).toBe('1')
    expect(settings.POSTGRES_PASSWORD).toMatch(/^[a-f0-9]{64}$/)
    expect(settings.SETUP_TOKEN).toMatch(/^[a-f0-9]{64}$/)
    expect(settings.ADMIN_MFA_ENCRYPTION_KEY).toMatch(/^[\w-]{43}$/)
    expect(settings.POSTGRES_PASSWORD === settings.SETUP_TOKEN).toBe(false)
    const other = run('prepare', `${randomUUID()}.example.test`, 'UTC')
    expect(other.status).not.toBe(0)
    expect(readFileSync(file, 'utf8') === initial).toBe(true)
    const token = run('token')
    expect(token.status).not.toBe(0)
    const output = [task, other, token].map(r => r.stdout + r.stderr).join('')
    for (const s of [settings.POSTGRES_PASSWORD,settings.SETUP_TOKEN,settings.ADMIN_MFA_ENCRYPTION_KEY]) expect(output.includes(s)).toBe(false)
  } finally { rmSync(cwd, { recursive: true, force: true }) }
})

it('publishes only the TLS proxy and never adds a credential to a generated command', () => {
  const starter = readFileSync('START-HERE.html', 'utf8')
  expect(starter).toContain("connect-src 'none'")
  expect(starter).not.toMatch(/localStorage|sessionStorage|fetch\(|XMLHttpRequest|document.cookie|type="password"/i)
  const file = readFileSync('compose.live.yaml', 'utf8')
  expect(file).toContain('ports: !override')
  expect(file).toContain('https://${PW_HOST:')
  expect(file).not.toMatch(/5432|3000|8443/)
  const proxy = readFileSync('scripts/docker/LiveCaddyfile', 'utf8')
  expect(proxy).not.toMatch(/tls internal/)
  expect(proxy).toContain('header_up -X-Real-IP')
  expect(proxy).toContain('header_up -X-Vercel-Forwarded-For')
  expect(proxy).toContain('header_up X-Forwarded-For {http.request.remote.host}')
})
