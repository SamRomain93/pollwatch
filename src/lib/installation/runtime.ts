import 'server-only'

import { Pool } from 'pg'
import { buildPoolConfig, resolveDatabaseUrl } from '../db/connection-url'
import { initializeSchema, readJournal, readSchemaStatus, type DatabaseClient, type Migration, type SchemaStatus } from './migrations'
import { claimFirstOwner, hasAccounts, hasSetupToken, setupOrigin, type OwnerClaim, type OwnerInput } from './owner'

let pool: Pool | undefined
let journal: Migration[] | undefined

async function withDatabase<T>(url: string, operation: (client: DatabaseClient) => Promise<T>): Promise<T> {
  if (!pool) {
    pool = new Pool({ ...buildPoolConfig(url), max: 2, connectionTimeoutMillis: 5000, idleTimeoutMillis: 10000 })
    pool.on('error', () => console.error('[installation] Idle database connection closed.'))
  }
  const client = await pool.connect()
  try {
    return await operation(client)
  } finally {
    client.release()
  }
}

function releaseJournal() {
  return journal ??= readJournal()
}

async function getSchema(initialize: boolean): Promise<SchemaStatus> {
  const url = resolveDatabaseUrl()
  if (!url) return { kind: 'unconfigured' }
  let release: Migration[]
  try {
    release = releaseJournal()
  } catch {
    return { kind: 'invalid-release' }
  }
  try {
    return await withDatabase(url, (client) => initialize
      ? initializeSchema(client, release, process.env.DATABASE_ALLOW_UPGRADE === '1')
      : readSchemaStatus(client, release))
  } catch {
    return { kind: 'unavailable' }
  }
}

export type InstallationState = SchemaStatus['kind'] | 'installed' | 'needs-owner' | 'setup-disabled'

/** For public routing. Read-only, handles an empty/unconfigured database, and returns no details. */
export async function getInstallationState(): Promise<Exclude<InstallationState, 'ready'>> {
  const schema = await getSchema(false)
  if (schema.kind !== 'ready') return schema.kind
  const url = resolveDatabaseUrl()
  if (!url) return 'unconfigured'
  try {
    if (schema.bootstrap === 'complete' || await withDatabase(url, hasAccounts)) return 'installed'
    return hasSetupToken() && setupOrigin(process.env.SITE_URL) ? 'needs-owner' : 'setup-disabled'
  } catch {
    return 'unavailable'
  }
}

/** Runtime entry point; never call from build tooling or rendering. */
export async function prepareInstallation(): Promise<void> {
  const schema = await getSchema(true)
  if (schema.kind === 'ready' || schema.kind === 'unconfigured') return
  // Do not serve the application against an unknown schema. Only safe error codes go to logs.
  throw new Error(`[installation] Database startup refused (${schema.kind}). See docs/installation.md.`)
}

export async function bootstrapOwner(input: OwnerInput): Promise<OwnerClaim> {
  const url = resolveDatabaseUrl()
  if (!url) return { kind: 'unavailable' }
  try {
    const release = releaseJournal()
    return await withDatabase(url, (client) => claimFirstOwner(client, release, input))
  } catch {
    return { kind: 'unavailable' }
  }
}

/** Call only after a current owner session has been authorized. No connection or secret values. */
export async function getInstallationHealth() {
  return {
    schema: await getSchema(false),
    siteOriginConfigured: Boolean(setupOrigin(process.env.SITE_URL)),
    setupSecretPresent: Boolean(process.env.SETUP_TOKEN),
    localDatabaseTransport: process.env.DATABASE_SSL === 'disable',
    upgradePermissionEnabled: process.env.DATABASE_ALLOW_UPGRADE === '1',
  }
}
