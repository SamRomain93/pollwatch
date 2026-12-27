import { describe, expect, it } from 'vitest'

import { maskEmail, redactEmails } from './redact'

describe('maskEmail', () => {
  it('keeps the first letters and the top-level domain', () => {
    expect(maskEmail('jane@green.test')).toBe('j***@g***.test')
    expect(maskEmail('linda@mail.example.org')).toBe('l***@m***.org')
  })

  it('does not echo something that is not an address', () => {
    expect(maskEmail('nobody')).toBe('***')
  })
})

describe('redactEmails', () => {
  it('masks every address in a log line', () => {
    const line = '[email] Campaign Commander 403: nope (to jane@green.test, cc bob@yellow.test)'
    const out = redactEmails(line)
    expect(out).toBe('[email] Campaign Commander 403: nope (to j***@g***.test, cc b***@y***.test)')
    expect(out).not.toContain('jane@')
  })

  it('masks addresses inside errors and objects', () => {
    expect(redactEmails(new Error('duplicate key jane@green.test'))).not.toContain('jane@green.test')
    expect(redactEmails({ to: ['jane@green.test'] })).toBe('{"to":["j***@g***.test"]}')
  })

  it('leaves text without addresses alone', () => {
    expect(redactEmails('The operation was aborted due to timeout')).toBe(
      'The operation was aborted due to timeout',
    )
  })
})
