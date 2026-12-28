import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const start = vi.hoisted(() => vi.fn())
vi.mock('./runtime', () => ({ prepareInstallation: start }))

beforeEach(() => start.mockReset().mockResolvedValue(undefined))
afterEach(() => vi.unstubAllEnvs())

it('initializes at Node runtime but not at build time or on Edge', async () => {
  const { register } = await import('../../instrumentation')
  vi.stubEnv('NEXT_RUNTIME', 'nodejs')
  vi.stubEnv('NEXT_PHASE', 'phase-production-build')
  await register()
  vi.stubEnv('NEXT_PHASE', 'phase-production-server')
  vi.stubEnv('NEXT_RUNTIME', 'edge')
  await register()
  expect(start).not.toHaveBeenCalled()
  vi.stubEnv('NEXT_RUNTIME', 'nodejs')
  await register()
  expect(start).toHaveBeenCalledOnce()
})

function link(repo: string) {
  return spawnSync(process.execPath, ['scripts/vercel-deploy-url.mjs', repo], { encoding: 'utf8' })
}

describe('deployment templates', () => {
  it('generates a user-repo Vercel clone link that offers the Supabase storage integration', () => {
    const result = link('https://github.com/example-team/observer-scheduler')
    expect(result.status, result.stderr).toBe(0)
    const url = new URL(result.stdout.trim())
    expect(url.origin + url.pathname).toBe('https://vercel.com/new/clone')
    expect(url.searchParams.get('repository-url')).toBe(
      'https://github.com/example-team/observer-scheduler',
    )
    expect(url.searchParams.get('env')).toBe('SETUP_TOKEN,POLLWATCHER_DEPLOYMENT,NEXT_PUBLIC_TIME_ZONE')
    expect(url.searchParams.get('envDescription')).toContain('supabase-session')
    expect(JSON.parse(url.searchParams.get('stores')!)).toEqual([
      {
        type: 'integration',
        integrationSlug: 'supabase',
        productSlug: 'supabase',
        protocol: 'storage',
        allowConnectExistingProduct: false,
      },
    ])
  })

  it('rejects credential-bearing, non-root, and non-approved repository URLs without echoing them', () => {
    const repo = new URL('https://github.com/example/thing')
    repo.username = 'invalid-user'
    for (const target of [
      repo.href,
      'https://github.com/example/thing/issues',
      'http://github.com/example/thing',
      'https://example.test/example/thing',
      'https://github.com/example/thing?token=private-token',
    ]) {
      const result = link(target)
      expect(result.status).toBe(64)
      expect(result.stdout).toBe('')
      expect(result.stderr).not.toContain('private-token')
    }
  })

  it('packages the complete journal and uses a loopback PostgreSQL listener behind a local HTTPS proxy', async () => {
    const { default: config } = await import('../../../next.config')
    expect(config.outputFileTracingIncludes?.['/*']).toEqual(
      expect.arrayContaining(['./drizzle/*.sql', './drizzle/meta/_journal.json']),
    )
    const docker = readFileSync('Dockerfile', 'utf8')
    const compose = readFileSync('compose.yaml', 'utf8')
    expect(docker).toContain('COPY --from=build --chown=node:node /app/drizzle ./drizzle')
    expect(docker).toContain('USER node')
    expect(docker).not.toMatch(/^ARG (DATABASE_URL|SETUP_TOKEN|ADMIN_MFA_ENCRYPTION_KEY)/m)
    expect(compose).toContain('ADMIN_MFA_REQUIRED: ${ADMIN_MFA_REQUIRED:-0}')
    expect(compose).toContain('ADMIN_MFA_ENCRYPTION_KEY: ${ADMIN_MFA_ENCRYPTION_KEY:-}')
    expect(compose).toContain('network_mode: "service:db"')
    expect(compose).toContain('listen_addresses=127.0.0.1')
    expect(compose).toContain('SITE_URL: https://localhost:8443')
    const app = compose.split('\n  app:')[1].split('\n  proxy:')[0]
    const [build, runtime] = app.split('\n    environment:')
    for (const section of [build, runtime]) {
      expect(section).toContain('NEXT_PUBLIC_TIME_ZONE: ${NEXT_PUBLIC_TIME_ZONE:-}')
    }
    expect(compose).toContain('127.0.0.1:8443:8443')
    expect(readFileSync('scripts/docker/Caddyfile', 'utf8')).toContain('tls internal')
  })

  it('strips client-supplied identity headers and sets only the connection IP upstream', () => {
    const proxy = readFileSync('scripts/docker/Caddyfile', 'utf8')
    expect(proxy).toMatch(/reverse_proxy db:3000 \{[^}]*header_up -X-Real-IP\s+header_up -X-Vercel-Forwarded-For\s+header_up X-Forwarded-For \{http.request.remote.host\}/)
  })
})
