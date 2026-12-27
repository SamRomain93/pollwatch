import { describe, expect, it } from 'vitest'
import { resolveBrand } from './brand/profile'
import { telHref } from './tel'

describe('telHref', () => {
  it('normalizes US numbers', () => {
    for (const value of ['(202) 555-0101', '202-555-0101', '2025550101']) {
      expect(telHref(value)).toBe('tel:+12025550101')
    }
  })
  it('keeps a leading country code', () => {
    for (const value of ['12025550101', '+1 (202) 555-0101', '1-202-555-0101']) {
      expect(telHref(value)).toBe('tel:+12025550101')
    }
  })
  it('renders the configured number', () => {
    expect(telHref(resolveBrand({ phone: '202-555-0101' }).phone)).toMatch(/^tel:\+1\d{10}$/)
  })
  it('rejects malformed numbers', () => {
    expect(() => telHref('202555010')).toThrow(/10-digit/)
    expect(() => telHref('22025550101')).toThrow(/10-digit/)
  })
})
