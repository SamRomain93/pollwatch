/**
 * Keep volunteer email addresses out of log lines.
 *
 * Vercel keeps runtime logs outside this database, so a log line must not
 * carry a full address. `maskEmail` keeps the first letter of the name and
 * of the domain, plus the top-level domain: jane@green.test -> j***@g***.test.
 */

const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g

export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@')
  if (at <= 0) return '***'
  const local = email.slice(0, at)
  const domain = email.slice(at + 1)
  const dot = domain.lastIndexOf('.')
  const tld = dot > 0 ? domain.slice(dot) : ''
  const host = dot > 0 ? domain.slice(0, dot) : domain
  return `${local[0]}***@${host[0] ?? ''}***${tld}`
}

/** Any value as log text, with every email address in it masked. */
export function redactEmails(value: unknown): string {
  let text: string
  if (typeof value === 'string') text = value
  else if (value instanceof Error) text = value.stack ?? value.message
  else if (value === undefined) text = 'undefined'
  else {
    try {
      text = JSON.stringify(value) ?? String(value)
    } catch {
      text = String(value)
    }
  }
  return text.replace(EMAIL_PATTERN, (match) => maskEmail(match))
}
