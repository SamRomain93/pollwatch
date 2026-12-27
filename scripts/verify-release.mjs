// Local release gate. A clean, disconnected checkout is a prerequisite.
import { readdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'

const offline = process.argv.slice(2).includes('--offline')
if (process.argv.slice(2).some((x) => x !== '--offline'))
  throw Error('Only --offline is supported.')
if (readdirSync('.').some((x) => /^\.env(?:\.|$)/.test(x) && x !== '.env.example'))
  throw Error('Run in a clean checkout without private environment files.')
if (Number(process.versions.node.split('.')[0]) < 24) throw Error('Use Node.js 24 or later.')
const env = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  TMPDIR: process.env.TMPDIR,
  LANG: 'C',
  CI: '1',
  NEXT_TELEMETRY_DISABLED: '1',
  EMAIL_PROVIDER: 'console',
  SITE_URL: 'http://127.0.0.1:3000',
  DIGEST_PAUSED: '1',
  npm_config_audit: 'false',
  npm_config_fund: 'false',
  npm_config_ignore_scripts: 'true',
  npm_config_offline: offline ? 'true' : 'false',
}
const tasks = [
  ['run', 'check:release'],
  ['run', 'lint'],
  ['run', 'check'],
  ['run', 'db:check'],
  ['run', 'email:check'],
  ['run', 'sms:check'],
  ['run', 'test:transports'],
  ['run', 'db:drill', '--', '--tests'],
  ['run', 'build'],
  ['run', 'typecheck'],
]
if (!offline) tasks.push(['audit', '--package-lock-only', '--audit-level=high'])
for (const args of tasks) {
  const p = spawnSync('npm', args, { stdio: 'inherit', env, timeout: 420000 })
  if (p.status !== 0) {
    console.error(`Release stopped at npm ${args.join(' ')}`)
    process.exit(1)
  }
}
if (offline)
  console.warn('Offline gates completed. The online dependency advisory check was NOT run.')
else
  console.log('Local release gates passed. No upload, push, deployment or publication performed.')
