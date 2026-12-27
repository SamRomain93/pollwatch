import { describe, expect, it } from 'vitest'
import { parseCrewCsv, markExisting, reviewFingerprint } from './imports'

const header = 'first_name,last_name,email,consent_at,consent_text'
const stamp = '2026-08-01T12:00:00Z'
const now = new Date('2026-10-01T00:00:00Z')
const csv = (...rows: string[]) => [header, ...rows].join('\r\n')
const row = (email: string, consent = 'I agree to receive an account invitation by email.') => `Pat,One,${email},${stamp},${consent}`

describe('crew CSV', () => {
  it('keeps the exact quoted consent and normalizes email', () => {
    const text = '"I agree, by email.\r\nThis includes an account invite. "'
    expect(parseCrewCsv('\uFEFF' + csv(row(' PAT@EXAMPLE.TEST ', text)), now).rows[0]).toMatchObject({
      email: 'pat@example.test', consentAt: stamp, consentText: text.slice(1, -1), status: 'ready', line: 2,
    })
  })
  it('rejects missing consent, future or impossible dates, and ignores neither malformed quotes nor extra columns', () => {
    expect(parseCrewCsv(csv(row('a@example.test', ''), row('b@example.test').replace(stamp, '2026-11-01T00:00:00Z'), row('c@example.test').replace(stamp, '2026-02-30T00:00:00Z')), now).rows.map(r => r.status)).toEqual(['invalid', 'invalid', 'invalid'])
    expect(parseCrewCsv(csv(row('a@example.test', '"broken')), now).error).toBeTruthy()
    expect(parseCrewCsv(header + ',role', now).error).toBeTruthy()
  })
  it('excludes every duplicate email and existing volunteer/account', () => {
    const rows = parseCrewCsv(csv(row('a@example.test'), row('A@example.test', ''), row('owner@example.test'), row('new@example.test')), now).rows
    expect(markExisting(rows, new Set(['owner@example.test'])).map(r => r.status)).toEqual(['duplicate', 'invalid', 'existing', 'ready'])
  })
  it('identifies a changed reviewed payload', () => {
    const reviewed = parseCrewCsv(csv(row('a@example.test')), now).rows
    expect(reviewFingerprint(reviewed)).toBe(reviewFingerprint(structuredClone(reviewed)))
    expect(reviewFingerprint(reviewed)).not.toBe(reviewFingerprint([{ ...reviewed[0], consentText: 'changed' }]))
  })
})
