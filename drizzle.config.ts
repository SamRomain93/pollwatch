import './scripts/local-env'
import { defineConfig } from 'drizzle-kit'

import { buildPoolConfig, resolveDatabaseUrl } from './src/lib/db/connection-url'

// Use a direct connection for migrations. Configuration is shared with the app.
const url = resolveDatabaseUrl()
const config = url ? buildPoolConfig(url) : null

export default defineConfig({
  schema: './src/lib/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: {
    url: config?.connectionString ?? '',
    ...(config?.ssl === false ? { ssl: false } : { ssl: config?.ssl }),
  },
  strict: true,
  verbose: true,
})
