// Only change an explicitly selected, clean scratch checkout. No auto-merge or publish.
import { execFileSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
if (
  process.argv.length !== 2 ||
  readdirSync('.').some((f) => /^\.env(?:\.|$)/.test(f) && f !== '.env.example') ||
  git('status', '--porcelain') ||
  ['main', 'master', ''].includes(git('branch', '--show-current'))
) {
  throw Error(
    'Start on a clean, disposable update branch, with no environment files or extra flags.',
  )
}
const run = (...args) => execFileSync('npm', args, { stdio: 'inherit', timeout: 900000 })
run('update', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund')
run('ci', '--ignore-scripts', '--no-audit', '--no-fund')
run('run', 'release:verify')
console.log(
  'Review the local lockfile diff. Exact pins need a deliberate version change. Nothing was committed or published.',
)
