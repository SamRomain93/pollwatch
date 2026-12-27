import { readFileSync, existsSync } from 'node:fs'
import { expect, it } from 'vitest'
import { missingRls } from './migration-coverage.mjs'
const read = (path: string) => readFileSync(path, 'utf8')
const pkg = JSON.parse(read('package.json'))
const lock = JSON.parse(read('package-lock.json'))
it('versions the private source, not an npm publication', () => {
  expect(pkg.version).toEqual('0.4.0')
  expect(pkg.license).toEqual('MIT')
  expect(read('LICENSE')).toContain(` ${pkg.author} and PollWatcher contributors`)
  expect(pkg.private).toBe(true)
  expect([lock.version, lock.packages[''].version]).toEqual([pkg.version, pkg.version])
  expect(read('CHANGELOG.md')).toContain(`## ${pkg.version}`)
})
it('supports local verification and restricts hosted checks to public PRs or manual dispatch', () => {
  expect(pkg.scripts['release:verify']).toBe('node scripts/verify-release.mjs')
  expect(pkg.scripts['release:pack']).toBe('node scripts/package-release.mjs')
  expect(pkg.scripts['deps:refresh']).toBe('node scripts/update-dependencies.mjs')
  expect(read('scripts/verify-release.mjs')).toMatch(/db:drill/)
  expect(read('scripts/update-dependencies.mjs')).toContain('--ignore-scripts')
  expect(read('.github/workflows/ci.yml')).toMatch(/workflow_dispatch/)
  const workflow = read('.github/workflows/ci.yml')
  expect(workflow).toContain('pull_request:')
  expect(workflow).toContain("github.event_name == 'workflow_dispatch' || github.event.repository.private == false")
  expect(workflow).toContain("github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main'")
  expect(workflow).toContain('contents: read')
  expect(workflow).not.toMatch(/push:|pull_request_target|on: \[push|secrets\.|: write|self-hosted|schedule:/)
  for (const line of workflow.split('\n').filter(s => s.includes('uses:')))
    expect(line).toMatch(/actions\/[a-z-]+@[a-f0-9]{40} /)
  expect(workflow.match(/persist-credentials: false/g)).toHaveLength(2)
  expect(existsSync('docs/automation/dependabot.yml')).toBe(true)
})
it('keeps the shareable practice surface offline and free of intake or tracking', () => {
  const demo = read('public/demo.html')
  expect(demo).toContain("connect-src 'none'")
  expect(demo).not.toMatch(/<form|<input|fetch\(|localStorage|sessionStorage|https?:\/\//i)
  expect(demo).toContain('fictional')
})
it('tests a separate 0.1.0 upgrade against the pinned old ledger and documents rollback', () => {
  const run = read('scripts/qa-postgres.mjs')
  expect(run.includes('pollwatch_upgrade_qa')).toBe(true)
  expect(run.includes('ce29683e300b345be89175228c9bcd12918d5290c6423d352f98625892c08c2c')).toBe(
    true,
  )
  expect(read('docs/upgrading.md')).toContain('Restore into a separate')
})

it('checks quoted and unquoted public tables in migration order', () => {
  const created = `CREATE TABLE public.new_data (id int);
    CREATE TABLE IF NOT EXISTS "public"."OldData" (id int);
    create table Other (id int);
    -- ALTER TABLE public.new_data ENABLE ROW LEVEL SECURITY;
    ALTER TABLE ONLY PUBLIC.OTHER ENABLE ROW LEVEL SECURITY;
    ALTER TABLE "OldData" ENABLE ROW LEVEL SECURITY;`
  expect(missingRls(created)).toEqual(['new_data'])
  expect(missingRls(`${created} ALTER TABLE "new_data" ENABLE ROW LEVEL SECURITY;`)).toEqual([])
  expect(missingRls(`${created} ALTER TABLE other DISABLE ROW LEVEL SECURITY;`)).toEqual(['new_data', 'other'])
})

it('keeps the release test helper inside the Docker build context', () => {
  expect(read('scripts/check-invariants.mjs')).toContain('../src/lib/db/migration-coverage.mjs')
  expect(read('.dockerignore')).toContain('!src/**')
  expect(existsSync('src/lib/db/migration-coverage.mjs')).toBe(true)
})

it('uses the startup migration engine in the CLI and the native fresh install drill', () => {
  expect(pkg.scripts['db:migrate']).toBe('tsx scripts/migrate.ts')
  expect(read('scripts/migrate.ts')).toContain('initializeSchema(')
  expect(read('scripts/migrate.ts')).toContain("process.env.DATABASE_ALLOW_UPGRADE === '1'")
  expect(read('scripts/qa-postgres.mjs')).toContain("['scripts/migrate.ts']")
})

it('tests the documented PostgreSQL major version on hosted runners and in Compose', () => {
  const workflow = read('.github/workflows/ci.yml')
  expect(read('compose.yaml')).toContain('image: postgres:17-')
  expect(workflow).toContain('postgresql-17 postgresql-client-17')
  expect(workflow).toContain('signed-by=')
  expect(workflow).toContain('B97B0AFCAA1A47F044F244A07FCC7D46ACCC4CF8')
  expect(workflow).toContain('/usr/lib/postgresql/17/bin')
  expect(workflow).not.toContain('$(pg_config --bindir)')
  expect(read('scripts/qa-postgres.mjs')).toContain('PostgreSQL 17')
})
