/**
 * Write a backup to local files, for keeping a copy somewhere of your own.
 *
 *   npm run db:backup                    # ./backups/
 *   npm run db:backup -- --out /protected/storage
 *
 * Outputs contain personal data. Restrict permissions and encrypt storage.
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { connect } from './db'

function outDir(argv: string[]): string {
  const i = argv.indexOf('--out')
  return i >= 0 && argv[i + 1] ? argv[i + 1] : join(process.cwd(), 'backups')
}

async function main() {
  const dir = outDir(process.argv.slice(2))
  const { db, pool } = connect()

  try {
    const { buildBackup } = await import('../src/lib/backup')
    const { files, counts } = await buildBackup(db)

    mkdirSync(dir, { recursive: true })
    for (const file of files) {
      const path = join(dir, file.name)
      writeFileSync(path, file.content, 'utf8')
      console.log(`  ${path}`)
    }
    console.log(
      `\n${counts.volunteers} volunteers · ${counts.assignments} shift sign-ups · ${counts.accounts} accounts`,
    )
    console.log('Passwords are not included. Keep your original operator dataset separately.')
  } finally {
    await pool.end()
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
