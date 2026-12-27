/**
 * Structural invariants that types cannot express.
 *
 * Each check here corresponds to a real defect this project has already had or
 * come close to having. They are cheap greps, not a substitute for tests — the
 * point is that violating one is a build failure rather than a code review that
 * nobody does.
 *
 * Run with `npm run check`.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const failures = []
const check = (name, ok, detail) => {
  if (ok) {
    console.log(`  ok    ${name}`)
  } else {
    console.log(`  FAIL  ${name}`)
    failures.push(`${name}: ${detail}`)
  }
}

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry)
    if (statSync(path).isDirectory()) walk(path, out)
    else out.push(path)
  }
  return out
}

const srcFiles = walk('src')
const read = (p) => readFileSync(p, 'utf8')

// ---------------------------------------------------------------------------
// 1. Row Level Security on every table.
//
// Protect every public table, including deployments with a database HTTP API.
//
// Checked repo-wide, not per file: 0000_init.sql creates ten tables whose RLS
// lines all live in 0001. Per-file matching would fail on correct code.
// ---------------------------------------------------------------------------
{
  const sql = readdirSync('drizzle')
    .filter((f) => f.endsWith('.sql'))
    .map((f) => read(join('drizzle', f)))
    .join('\n')

  const created = [...sql.matchAll(/CREATE TABLE(?: IF NOT EXISTS)? "(\w+)"/gi)].map((m) => m[1])
  const secured = new Set(
    [...sql.matchAll(/ALTER TABLE "(\w+)" ENABLE ROW LEVEL SECURITY/gi)].map((m) => m[1]),
  )
  const missing = [...new Set(created)].filter((t) => !secured.has(t))
  check('every table has RLS enabled', missing.length === 0, `missing: ${missing.join(', ')}`)
}

// ---------------------------------------------------------------------------
// 2. Password hashes never leave the database.
//
// backup.ts exports an accounts CSV. It omits password_hash by listing columns
// explicitly; one `select()` with no argument would include it.
// ---------------------------------------------------------------------------
{
  const surfaces = srcFiles.filter(
    (p) =>
      p.startsWith(join('src', 'app', 'admin')) ||
      p.startsWith(join('src', 'lib', 'queries')) ||
      p === join('src', 'lib', 'backup.ts'),
  )
  const leaks = surfaces.filter((p) => /passwordHash|password_hash/.test(read(p)))
  check(
    'no password hash in admin, queries or backup',
    leaks.length === 0,
    `referenced in: ${leaks.join(', ')}`,
  )
}

// ---------------------------------------------------------------------------
// 3. Admin routes stay dynamic.
//
// Access control runs per request. Caching an admin page serves one admin's
// scoped view to another — a captain could be handed the county-wide render.
// ---------------------------------------------------------------------------
{
  const adminFiles = srcFiles.filter((p) => p.startsWith(join('src', 'app', 'admin')))
  const cached = adminFiles.filter((p) =>
    /force-static|'use cache'|export const revalidate/.test(read(p)),
  )
  check('no caching under /admin', cached.length === 0, `cached: ${cached.join(', ')}`)
}

// ---------------------------------------------------------------------------
// 4. Admin routes cannot write their own queries.
//
// Scope enforcement lives in src/lib/queries/scope.ts. A page importing the
// database directly can forget it, and that is precisely the leak class this
// whole design exists to prevent.
// ---------------------------------------------------------------------------
{
  const adminFiles = srcFiles.filter(
    (p) => p.startsWith(join('src', 'app', 'admin')) && /\.tsx?$/.test(p),
  )
  const direct = adminFiles.filter((p) => /from '@\/lib\/db'|from '@\/lib\/db\/schema'/.test(read(p)))
  check(
    'no direct database access under /admin',
    direct.length === 0,
    `imports @/lib/db: ${direct.join(', ')}`,
  )
}

// ---------------------------------------------------------------------------
// 5. The set of Server Action files is known.
//
// Every 'use server' file is a public HTTP endpoint. Adding one should be a
// deliberate act, not something that happens in passing.
// ---------------------------------------------------------------------------
{
  const EXPECTED = [
    join('src', 'app', 'account', 'security', 'actions.ts'),
    join('src', 'app', 'availability', 'actions.ts'),
    join('src', 'app', 'admin', 'actions.ts'),
    join('src', 'app', 'admin', 'crew', 'actions.ts'),
    join('src', 'app', 'admin', 'integrations', 'actions.ts'),
    join('src', 'app', 'admin', 'policy', 'actions.ts'),
    join('src', 'app', 'admin', 'schedule', 'actions.ts'),
    join('src', 'app', 'admin', 'retention', 'actions.ts'),
    join('src', 'app', 'polling-locations', 'actions.ts'),
    join('src', 'app', 'register', 'actions.ts'),
    join('src', 'app', 'interest', 'actions.ts'),
    join('src', 'app', 'install', 'actions.ts'),
    join('src', 'app', 'sign-in', 'actions.ts'),
    join('src', 'app', 'sign-in', 'mfa', 'actions.ts'),
    join('src', 'app', 'sign-in', 'reset', 'actions.ts'),
  ]
  const found = srcFiles.filter((p) => /^['"]use server['"]/m.test(read(p))).sort()
  const unexpected = found.filter((p) => !EXPECTED.includes(p))
  check(
    'no unreviewed Server Action files',
    unexpected.length === 0,
    `unexpected 'use server' in: ${unexpected.join(', ')} (add to EXPECTED in this script if intended)`,
  )
}

// ---------------------------------------------------------------------------
// 6. County-wide scope is minted in exactly one place.
// ---------------------------------------------------------------------------
{
  const minted = srcFiles.filter((p) => /kind: 'county'/.test(read(p)))
  const allowed = [join('src', 'lib', 'auth', 'dal.ts')]
  const extra = minted.filter((p) => !allowed.includes(p) && !p.endsWith('.test.ts'))
  check(
    "county scope is only constructed in dal.ts",
    extra.length === 0,
    `also constructed in: ${extra.join(', ')}`,
  )
}

// ---------------------------------------------------------------------------
// 7. siteUrl() is always awaited.
//
// It is async, so interpolating it directly produces links beginning with the
// literal text "[object Promise]". That is invisible in review, invisible in
// typecheck (template literals accept anything), and only shows up in somebody
// else's inbox — which is exactly what happened to the admin invite email.
// ---------------------------------------------------------------------------
{
  const offenders = []
  const DEFINITION = join('src', 'lib', 'url.ts')
  for (const path of srcFiles.filter((p) => /\.tsx?$/.test(p) && p !== DEFINITION)) {
    const text = read(path)
    for (const [index, line] of text.split('\n').entries()) {
      // Any use not immediately preceded by `await` — covers `${siteUrl()}`,
      // `foo(siteUrl())` and `const x = siteUrl()`.
      if (/(?<!await\s)\bsiteUrl\(\)/.test(line) && !line.includes('await siteUrl()')) {
        offenders.push(`${path}:${index + 1}`)
      }
    }
  }
  check(
    'siteUrl() is always awaited',
    offenders.length === 0,
    `used without await at: ${offenders.join(', ')}`,
  )
}

// 8. Private guide settings belong only in the authenticated server page.
{
  const page = join('src', 'app', 'guide', 'page.tsx')
  const guide = read(page)
  const hits = srcFiles.filter((p) => p !== page && read(p).includes('GUIDE_CONTACT'))
  check(
    'Guide requires a session and keeps contact settings server-side',
    guide.includes("await requireUser('/guide')") && guide.includes('process.env.GUIDE_CONTACT') &&
      !guide.includes('NEXT_PUBLIC_') && !guide.includes('use client') && hits.length === 0 &&
      /PROTECTED_PREFIXES[^\n]+['"]\/guide['"]/.test(read(join('src', 'proxy.ts'))),
    `Check guide access and settings. Other references: ${hits.join(', ')}`,
  )
}
console.log('')
if (failures.length > 0) {
  console.error(`${failures.length} invariant(s) violated:\n`)
  for (const f of failures) console.error(`  - ${f}`)
  process.exit(1)
}
console.log('All invariants hold.')
