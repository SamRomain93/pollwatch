import { existsSync } from 'node:fs'

// Local CLI mirrors the wizard file without executing it as shell code.
// Explicit shell settings take precedence; use literal values, not expansions.
if (existsSync('.env.local')) process.loadEnvFile('.env.local')
