import { Client } from 'pg'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildPoolConfig, resolveDatabaseUrl } from '../db/connection-url'
import { siteUrl } from '../url'
import { isSetupOrigin, setupOrigin } from './owner'

describe('explicit Supabase Marketplace session binding', () => {
  const ref = 'abcdefghij0123456789'
  const host = 'aws-1-us-east-1.pooler.supabase.com'
  const password = 'fixture/only:@#+?%= %2F&'
  beforeEach(() => {
    for (const [key, value] of Object.entries({
      DATABASE_URL: undefined, DATABASE_SSL: undefined, SITE_URL: undefined,
      VERCEL: '1', VERCEL_ENV: 'production', VERCEL_TARGET_ENV: 'production',
      VERCEL_PROJECT_PRODUCTION_URL: 'demo.vercel.app', VERCEL_URL: 'rotating.vercel.app',
      POLLWATCHER_DEPLOYMENT: 'supabase-session', SUPABASE_PROJECT_REF: ref,
      SUPABASE_URL: `https://${ref}.supabase.co`, POSTGRES_POOLER_HOST: host,
      POSTGRES_DATABASE: 'postgres', POSTGRES_USER: 'postgres', POSTGRES_PASSWORD: password,
      POSTGRES_URL: 'postgres://ignored.example.test/elsewhere',
    })) vi.stubEnv(key, value)
  })
  afterEach(() => vi.unstubAllEnvs())

  it('round-trips the raw password through pg, uses session mode and verified TLS without connecting', () => {
    const url = resolveDatabaseUrl()
    expect(Boolean(url)).toBe(true)
    const config = buildPoolConfig(url!)
    const client = new Client(config)
    expect([client.host, client.port, client.user, client.database]).toEqual([host, 5432, `postgres.${ref}`, 'postgres'])
    expect(client.password === password).toBe(true)
    expect(config.ssl).toMatchObject({ rejectUnauthorized: true })
  })

  it('uses only the canonical production domain for installation and account links, or a configured origin', async () => {
    expect(setupOrigin(undefined)).toBe('https://demo.vercel.app')
    expect(isSetupOrigin('https://rotating.vercel.app', undefined)).toBe(false)
    expect(await siteUrl()).toBe('https://demo.vercel.app')
    vi.stubEnv('SITE_URL', 'https://election.example.test')
    expect(await siteUrl()).toBe('https://election.example.test')
    expect(setupOrigin(process.env.SITE_URL)).toBe('https://election.example.test')
  })

  it('never infers a database or site for another target or an implicit integration', () => {
    for (const [key, value] of Object.entries({
      POLLWATCHER_DEPLOYMENT: undefined, VERCEL_ENV: 'preview', VERCEL: undefined, VERCEL_TARGET_ENV: 'staging',
    })) {
      const prior = process.env[key]
      vi.stubEnv(key, value)
      expect(Boolean(resolveDatabaseUrl())).toBe(false)
      expect(setupOrigin(undefined)).toBeNull()
      vi.stubEnv(key, prior)
    }
  })

  it('rejects malformed or conflicting database settings without falling back', () => {
    for (const [key, value] of Object.entries({
      DATABASE_URL: 'postgres://127.0.0.1/other', POSTGRES_POOLER_HOST: `${host}.example.test`,
      POSTGRES_DATABASE: 'other', SUPABASE_URL: 'https://other.supabase.co', SUPABASE_PROJECT_REF: 'bad:ref',
      POSTGRES_PASSWORD: '', POSTGRES_USER: 'someone_else', POLLWATCHER_DEPLOYMENT: 'unknown',
    })) {
      const prior = process.env[key]
      vi.stubEnv(key, value)
      expect(Boolean(resolveDatabaseUrl()), key).toBe(false)
      vi.stubEnv(key, prior)
    }
  })

  it('never treats a path, userinfo, port, or missing deployment domain as a trusted host', () => {
    for (const host of [undefined, 'demo.vercel.app/path', 'bad@example.test', 'example.test:443', '.test', 'localhost', '127.0.0.1']) {
      vi.stubEnv('VERCEL_PROJECT_PRODUCTION_URL', host)
      expect(setupOrigin(undefined)).toBeNull()
    }
  })
})
