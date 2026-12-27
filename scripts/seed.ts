import './local-env'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { connect } from './db'
import { schedule } from '../src/lib/setup/schedule'
import { SetupError } from '../src/lib/setup/sites'
import { install } from '../src/lib/setup/install'
import { ELECTION_TZ } from '../src/lib/time'

async function main() {
  const args = process.argv.slice(2)
  if (args.some((a) => !['--local-data', '--allow-remote', '--check'].includes(a)))
    throw new SetupError('Expected --check, --local-data or --allow-remote.')
  const custom = args.includes('--local-data')
  if (!custom && args.includes('--allow-remote')) throw new SetupError('The demo is local only.')
  const dir = custom ? 'data/local' : 'data/example'
  function read(file: string, optional = false) {
    try {
      return readFileSync(join(dir, file), 'utf8').replace(/^\uFEFF/, '')
    } catch (error) {
      if (optional && (error as NodeJS.ErrnoException).code === 'ENOENT') return ''
      throw new SetupError(`Cannot read ${dir}/${file}. Check the file and permissions.`)
    }
  }
  const json = read('elections.json')
  let input: unknown
  try {
    input = JSON.parse(json)
  } catch {
    throw new SetupError(`Invalid JSON in ${dir}/elections.json.`)
  }
  const plan = schedule(
    input,
    read('election-day-locations.csv'),
    read('early-voting-locations.csv', true),
  )
  console.log(
    `${dir} (${ELECTION_TZ}): ${plan.cycles.length} election(s), ${plan.sites.election_day.length} Election Day and ${plan.sites.early_voting.length} early sites, ${plan.shiftCount} shifts.`,
  )
  for (const { values } of plan.cycles)
    console.log(
      `${values.slug}: ${values.electionDate}, ${!values.isActive ? 'hidden' : values.shiftSignupsOpen ? 'OPEN' : 'closed'}`,
    )
  if (args.includes('--check')) {
    console.log('Input check only. No database connection or writes.')
    return
  }
  const { db, pool } = connect({ requireLocal: !custom || !args.includes('--allow-remote') })
  try {
    await install(db, plan, 'repeat')
    console.log('Import committed.')
  } finally {
    await pool.end()
  }
}

main().catch((error) => {
  console.error(
    error instanceof SetupError
      ? error.message
      : 'Import failed. Check DATABASE_URL, local-only protection, TLS and migrations. Verify the database before retrying.',
  )
  process.exitCode = 1
})
