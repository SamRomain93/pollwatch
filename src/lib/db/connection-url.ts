import { marketplaceDatabase } from './marketplace'

// Scripts and the application must agree on the same explicitly selected database.
export function resolveDatabaseUrl(): string | undefined {
  if (process.env.POLLWATCHER_DEPLOYMENT) return marketplaceDatabase(process.env)
  return process.env.DATABASE_URL?.trim() || undefined
}

export function requireDatabaseUrl(): string {
  const url = resolveDatabaseUrl()
  if (!url) throw new Error('Set DATABASE_URL to the intended PostgreSQL database.')
  return url
}

export function poolingWarning(url: string): string | null {
  return /db\.[a-z0-9]+\.supabase\.co/.test(url)
    ? 'Consider a session pooler for serverless deployments.' : null
}

type SslConfig = false | { rejectUnauthorized: true; ca?: string }

export function buildPoolConfig(url: string): { connectionString: string; ssl: SslConfig; max: number } {
  const parsed = new URL(url)
  if (!['postgresql:', 'postgres:'].includes(parsed.protocol) || !parsed.hostname) {
    throw new Error('Expected a PostgreSQL URL with an explicit hostname.')
  }
  const name = decodeURIComponent(parsed.pathname.slice(1))
  if (!name.trim() || name.includes('/') || name.includes('\0')) {
    throw new Error('Expected an explicit database name in the PostgreSQL URL.')
  }
  // Do not let driver query parameters override the selected host or TLS settings.
  for (const key of parsed.searchParams.keys()) {
    if (!['application_name', 'connect_timeout'].includes(key)) {
      throw new Error('Remove database URL options other than application_name or connect_timeout. Configure TLS separately.')
    }
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)
  const disabled = process.env.DATABASE_SSL === 'disable'
  if (disabled && !local) throw new Error('Only local development databases may disable TLS.')
  const ca = process.env.DATABASE_CA_CERT?.replace(/\\n/g, '\n')
  const ssl: SslConfig = disabled ? false : { rejectUnauthorized: true, ...(ca ? { ca } : {}) }
  return { connectionString: parsed.toString(), ssl, max: Number(process.env.DATABASE_POOL_MAX ?? 5) }
}
