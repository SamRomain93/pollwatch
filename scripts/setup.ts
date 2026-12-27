import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { randomBytes } from 'node:crypto'
import { apiProviders } from '../src/lib/notify/api'

async function main() {
  if (existsSync('.env.local'))
    throw new Error('.env.local already exists. Edit it privately; setup never overwrites it.')
  if (process.argv.length !== 2)
    throw new Error('Run npm run setup with no arguments. Never paste credentials here.')
  const template = readFileSync('.env.example', 'utf8')
  const fields = new Map<string, string>()
  const rl = createInterface({ input: process.stdin, output: process.stdout, crlfDelay: Infinity })
  const lines = rl[Symbol.asyncIterator]()
  async function ask(key: string, label: string, fallback = '') {
    process.stdout.write(`${label}${fallback ? ` [${fallback}]` : ''}: `)
    const next = await lines.next()
    if (next.done) throw new Error('Setup canceled.')
    const value = next.value.trim() || fallback
    if (!value && ['NEXT_PUBLIC_ORG_STATE', 'NEXT_PUBLIC_ORG_PHONE'].includes(key)) return ''
    if (!value || /["\r\n$\\]/.test(value))
      throw new Error(
        `Check ${key}. Use a nonempty single line without double quotes, backslashes or dollar signs.`,
      )
    fields.set(key, value)
    return value
  }
  let provider = 'console'
  try {
    console.log(
      'Set up a new local installation. Enter public information only. Press Enter to use an example. No database changes or email will be sent.',
    )
    for (const [name, label] of [
      ['ORG_NAME', 'Organization'],
      ['JURISDICTION', 'Jurisdiction'],
      ['ORG_STATE', 'Two-letter state (optional for browser setup)'],
      ['ORG_EMAIL', 'Public organizer mailbox'],
      ['ORG_PHONE', 'Public phone with area code (optional)'],
      ['TIME_ZONE', 'Your IANA time zone, e.g. America/Chicago'],
      ['PRECINCT_URL', 'HTTPS lookup link or /contact'],
      ['ELIGIBILITY', 'Eligibility statement'],
    ]) {
      const key = 'NEXT_PUBLIC_' + name
      const fallback = template
        .split('\n')
        .find((line) => line.startsWith(key + '='))
        ?.slice(key.length + 1)
        .replace(/^"|"$/g, '')
      process.env[key] = await ask(key, label, fallback)
    }
    await import('../src/lib/config')
    const choices = ['console', 'campaign-commander', 'resend', 'smtp', ...apiProviders]
    provider = (
      await ask('EMAIL_PROVIDER', `Email (${choices.join(', ')})`, 'console')
    ).toLowerCase()
    if (!choices.includes(provider)) throw new Error('Select one of the listed email providers.')
    fields.set('EMAIL_PROVIDER', provider)
    if (provider !== 'console') {
      const sender = await ask(
        'EMAIL_FROM',
        'Verified sending mailbox',
        fields.get('NEXT_PUBLIC_ORG_EMAIL'),
      )
      const { isMailbox } = await import('../src/lib/notify/email')
      if (!isMailbox(sender)) throw new Error('Use a single sending address.')
      if (provider === 'api') {
        const endpoint = await ask('EMAIL_API_URL', 'HTTPS mail endpoint without a key or token')
        const parsed = URL.canParse(endpoint) ? new URL(endpoint) : null
        if (
          !parsed ||
          parsed.protocol !== 'https:' ||
          parsed.username ||
          parsed.password ||
          parsed.search ||
          parsed.hash
        )
          throw new Error('Use the final HTTPS URL without credentials, query or fragment.')
      }
      if (provider === 'mailgun') {
        await ask('MAILGUN_DOMAIN', 'Verified Mailgun domain')
        const region = await ask('MAILGUN_REGION', 'Region (us or eu)', 'us')
        if (!['us', 'eu'].includes(region)) throw new Error('Choose us or eu.')
      }
    }
  } finally {
    rl.close()
  }
  fields.set('SETUP_TOKEN', randomBytes(32).toString('hex'))
  const contents = template
    .split('\n')
    .map((line) => {
      const key = line.split('=', 1)[0]
      return fields.has(key) ? `${key}=${JSON.stringify(fields.get(key))}` : line
    })
    .join('\n')
  writeFileSync('.env.local', contents, { flag: 'wx', mode: 0o600 })
  console.log(
    'Wrote .env.local with a one-time SETUP_TOKEN. Verify SITE_URL and your new, empty DATABASE_URL before starting. Open /install and use the token privately, then remove it and restart.',
  )
  if (provider !== 'console') {
    const key =
      provider === 'campaign-commander'
        ? 'CAMPAIGN_COMMANDER_TRANSACTIONAL_KEY'
        : provider === 'resend'
          ? 'RESEND_API_KEY'
          : provider === 'smtp' ? 'SMTP_HOST, SMTP_PORT, SMTP_USER and SMTP_PASSWORD' : 'EMAIL_API_KEY'
    console.log(
      `Set ${key} privately on the server. ${provider === 'api' ? 'Map fields with EMAIL_API_CONFIG if needed. ' : ''}See docs/email.md.`,
    )
  }
  console.log(
    'Next: npm run email:check. Follow README.md to create an owner and import locations in Admin > Setup.',
  )
}
main().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
