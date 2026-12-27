import 'server-only'

import { createHash } from 'node:crypto'
import { z } from 'zod'

export const CSV_LIMIT = 80_000
export const CSV_MAX_ROWS = 100
export const CSV_HEADER = 'first_name,last_name,email,consent_at,consent_text'
const emailSchema = z.email().max(160)
const dateSchema = z.iso.datetime({ offset: true })

export type ImportRow = {
  line: number
  firstName: string
  lastName: string
  email: string
  consentAt: string
  consentText: string
  status: 'ready' | 'duplicate' | 'invalid' | 'existing'
  reason?: string
}

/** Strict UTF-8 CSV; preserve the consent wording, including embedded CRLF. */
export function parseCrewCsv(source: string, now = new Date()): { rows: ImportRow[]; error?: string } {
  const fail = (error: string) => ({ rows: [], error })
  if (Buffer.byteLength(source) > CSV_LIMIT) return fail('Use a CSV of 80 KB or less.')
  if (source.includes('\0')) return fail('The CSV contains a null character.')
  const input = source.replace(/^\uFEFF/, '')
  const records: Array<{ fields: string[]; line: number }> = []
  let fields: string[] = [], field = '', mode: 'plain' | 'quoted' | 'closed' = 'plain'
  let line = 1, recordLine = 1
  const endField = () => { fields.push(field); field = ''; mode = 'plain' }
  const endRecord = () => {
    endField()
    if (fields.length > 1 || fields[0] !== '') records.push({ fields, line: recordLine })
    fields = []
  }
  for (let i = 0; i < input.length; i++) {
    const char = input[i]
    const newline = char === '\n' || char === '\r'
    const crlf = char === '\r' && input[i + 1] === '\n'
    if (mode === 'quoted') {
      if (char === '"' && input[i + 1] === '"') { field += '"'; i++ }
      else if (char === '"') mode = 'closed'
      else if (newline) { field += crlf ? '\r\n' : char; if (crlf) i++; line++ }
      else field += char
    } else if (char === ',') {
      endField()
    } else if (newline) {
      endRecord()
      if (records.length > CSV_MAX_ROWS + 1) return fail(`Use no more than ${CSV_MAX_ROWS} contact rows.`)
      if (crlf) i++
      recordLine = ++line
    } else if (char === '"' && mode === 'plain' && !field) {
      mode = 'quoted'
    } else if (char === '"' || mode === 'closed') {
      return fail(`Invalid CSV quoting on line ${line}.`)
    } else field += char
  }
  if (mode === 'quoted') return fail(`Unclosed CSV quote beginning on line ${recordLine}.`)
  endRecord()
  if (records.length > CSV_MAX_ROWS + 1) return fail(`Use no more than ${CSV_MAX_ROWS} contact rows.`)
  if (JSON.stringify(records.shift()?.fields) !== JSON.stringify(CSV_HEADER.split(','))) {
    return fail(`Expected exactly these columns: ${CSV_HEADER}`)
  }
  if (!records.length) return fail('The CSV does not contain any contacts.')

  const counts = new Map<string, number>()
  const rows = records.map(({ fields, line }): ImportRow => {
    const [first = '', last = '', mailbox = '', consentAt = '', consentText = ''] = fields
    const firstName = first.trim(), lastName = last.trim(), email = mailbox.trim().toLowerCase()
    if (emailSchema.safeParse(email).success) counts.set(email, (counts.get(email) ?? 0) + 1)
    let reason: string | undefined
    if (fields.length !== 5) reason = 'Expected five columns.'
    else if (!firstName || !lastName || firstName.length > 80 || lastName.length > 80 || /[\r\n]/.test(firstName + lastName)) reason = 'Enter both names (80 characters max).'
    else if (!emailSchema.safeParse(email).success) reason = 'Invalid email address.'
    else if (!dateSchema.safeParse(consentAt).success || !Number.isFinite(Date.parse(consentAt)) || Date.parse(consentAt) > now.getTime()) reason = 'Use the original consent date and time with its UTC offset.'
    else if (!consentText.trim() || consentText.length > 1500) reason = 'Provide the exact email-invitation consent wording (1,500 characters max).'
    return { line, firstName, lastName, email, consentAt, consentText, status: reason ? 'invalid' : 'ready', reason }
  })
  return { rows: rows.map(r => r.status === 'ready' && (counts.get(r.email) ?? 0) > 1
    ? { ...r, status: 'duplicate', reason: 'Repeated email in this file; all occurrences skipped.' }
    : r) }
}

export function markExisting(rows: ImportRow[], addresses: Set<string>): ImportRow[] {
  return rows.map(r => r.status === 'ready' && addresses.has(r.email)
    ? { ...r, status: 'existing', reason: 'Already on file or blocked from import. No changes.' }
    : r)
}

export function reviewFingerprint(rows: ImportRow[]): string {
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex')
}
