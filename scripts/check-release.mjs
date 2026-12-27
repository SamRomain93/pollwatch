// A distribution check, not a deployment or a general-purpose secret scanner.
import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const failures = new Set()
const expectedData = new Set([
  'data/example/elections.json',
  'data/example/early-voting-locations.csv',
  'data/example/election-day-locations.csv',
])
function collect(dir = '.') {
  const entries = []
  for (const child of readdirSync(dir, { withFileTypes: true })) {
    const file = join(dir, child.name)
    if (['.next', 'node_modules', 'coverage', 'next-env.d.ts', 'tsconfig.tsbuildinfo'].includes(file)) continue
    if (child.isDirectory()) entries.push(...collect(file))
    else entries.push(file.replaceAll('\\', '/'))
  }
  return entries
}
const paths = new Set(existsSync('.git')
  ? execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean)
  : collect())
for (const file of ['LICENSE', 'README.md', 'START-HERE.html', 'scripts/launch.sh', 'scripts/docker/LiveCaddyfile', 'compose.live.yaml', 'CONTRIBUTING.md', 'SECURITY.md', 'SUPPORT.md', 'CODE_OF_CONDUCT.md', 'AGENTS.md', 'docs/hosting.md',
  '.github/pull_request_template.md', '.github/workflows/ci.yml', '.github/ISSUE_TEMPLATE/bug_report.yml', '.github/ISSUE_TEMPLATE/feature_request.yml', 'docs/operating.md', 'docs/email.md', '.env.example', 'package-lock.json', ...expectedData]) {
  if (!paths.has(file)) failures.add(`Missing: ${file}`)
}
const read = (path) => readFileSync(path, 'utf8')
for (const file of paths) {
  if (!lstatSync(file).isFile() || /(^|\/)(\.git|\.vercel|\.next|node_modules|backups|exports|private|\.npmrc)(\/|$)/i.test(file) ||
      (/(^|\/)\.env/i.test(file) && file !== '.env.example') ||
      (/^data\/|\.(csv|xlsx?|sqlite\w*|dump|log|pem|key|p12|zip|tar|gz|bak)$/i.test(file) && !expectedData.has(file)) ||
      (/\.sql$/i.test(file) && !/^drizzle\/\d{4}_[a-z0-9_]+\.sql$/.test(file))) {
    failures.add(`Unexpected path: ${file}`)
    continue
  }
  const text = read(file)
  if (/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|(?:ghp_|github_pat_|sk_live_)[\w-]{20,}|AKIA[A-Z0-9]{16}|postgres(?:ql)?:\/\/[^\s/@:]+:[^\s/@]+@/i.test(text)) {
    failures.add(`Check for secrets: ${file}`)
  }
  // Include fixtures, comments, demo files and generated snapshots. Do not put
  // organization-specific deny lists or personal data into this distribution.
  if (/(?:^|[\s'"`])\/(?:Users|home)\/[^/\s]+\//m.test(text) || /[A-Za-z]:\\Users\\[^\\\s]+\\/i.test(text)) failures.add(`Local path: ${file}`)
  if (/"state"\s+text\s+DEFAULT\s+'[A-Z]{2}'/i.test(text) || /"name":\s*"state",[^}]*"default":\s*"'[A-Z]{2}'"/i.test(text)) failures.add(`Unexpected regional default: ${file}`)
  for (const m of text.matchAll(/(?<![\w-])(?:\+?1[ .-]?)?\(?([2-9]\d\d)\)?[ .-]?(555)[ .-]?(\d{4})(?![\w-])/g)) {
    if (m[1] !== '202' || !m[3].startsWith('01')) failures.add(`Use a reserved example number: ${file}`)
  }
  for (const match of text.matchAll(/[\w.+-]+@([a-z0-9.-]+\.[a-z]{2,})/gi)) {
    if (!/(^|\.)(example\.(com|net|org)|example|test|invalid)$/i.test(match[1])) failures.add(`Review contact address: ${file}`)
  }
}
for (const line of read('.env.example').split(/\r?\n/)) {
  if (/^[A-Z_]*(?:SECRET|KEY|TOKEN|PASSWORD|GUIDE_CONTACT|BACKUP_EMAIL|CONFIRMATION_ALERT_EMAIL|EMAIL_FROM|EMAIL_REPLY_TO|EMAIL_API_URL|EMAIL_API_CONFIG|MAILGUN_DOMAIN)\s*=\s*\S+/.test(line)) failures.add('Example environment contains a private setting')
}
if (/^NEXT_PUBLIC_ORG_(?:STATE|PHONE)=.+$/m.test(read('.env.example'))) failures.add('Do not ship a default state or phone')
if (!/^EMAIL_PROVIDER=console\r?$/m.test(read('.env.example'))) failures.add('Restore local-only demo mail')
const pkg = JSON.parse(read('package.json'))
const locked = JSON.parse(read('package-lock.json'))
if (pkg.name !== locked.name || pkg.version !== locked.version || pkg.version !== locked.packages[''].version ||
    !read('CHANGELOG.md').includes(`## ${pkg.version}\n`)) failures.add('Synchronize package, lockfile and change log versions')
if (!pkg.author || !read('LICENSE').includes(` ${pkg.author} `) || !read('README.md').includes(` ${pkg.author} `))
  failures.add('Retain the author credit and MIT notice')
const compose = read('compose.yaml')
const settings = read('.env.example')
for (const name of new Set(['src/lib/notify/smtp.ts', 'src/lib/notify/email.ts', 'src/lib/notify/sms-api.ts', 'src/lib/notify/sms.ts',
  'src/lib/notify/api.ts', 'src/lib/notify/delivery.ts', 'src/lib/notify/adapters.ts'].flatMap(file =>
  Array.from(read(file).matchAll(/process\.env\.((?:SMS|SMTP|EMAIL|RESEND|MAILGUN|CAMPAIGN_COMMANDER)_[A-Z_]+)/g), m => m[1])))) {
  if (!compose.includes(`      ${name}: `) || !settings.includes(`${name}=`)) failures.add(`Missing transport setting: ${name}`)
}
if (!pkg.private || pkg.license !== 'MIT' || !read('LICENSE').startsWith('MIT License')) failures.add('Check license and npm publication guard')
if (!read('src/lib/config.ts').includes('organizers@example.test')) failures.add('Restore the fictional operator profile')
const elections = JSON.parse(read('data/example/elections.json'))
if (elections.length !== 1 || elections[0].slug !== 'demo-election' || elections[0].shiftSignupsOpen !== false) failures.add('Restore the closed demo election')
for (const path of expectedData) {
  if (!path.endsWith('.csv')) continue
  const rows = read(path).trim().split(/\r?\n/)
  if (rows.length !== 2 || !rows[1].startsWith('example-') || !rows[1].includes('Fictional Way,Sample City,ZZ,00000')) failures.add(`Check demo fixture: ${path}`)
}
if (failures.size) {
  for (const problem of failures) console.error(problem)
  process.exitCode = 1
} else {
  console.log(`Source release checks passed for ${paths.size} files.`)
}
