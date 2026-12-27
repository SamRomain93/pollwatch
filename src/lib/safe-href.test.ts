import { describe, expect, it } from 'vitest'

import { isExternalHref, safeHref } from './safe-href'

describe('safeHref', () => {
  it('allows the schemes real content uses', () => {
    expect(safeHref('https://elections.example.test/lookup')).toBe(
      'https://elections.example.test/lookup',
    )
    expect(safeHref('http://example.org')).toBe('http://example.org')
    expect(safeHref('mailto:organizers@example.test')).toBe('mailto:organizers@example.test')
    expect(safeHref('tel:2025550101')).toBe('tel:2025550101')
  })

  it('allows relative and fragment links, which cannot carry a scheme', () => {
    expect(safeHref('/instructions')).toBe('/instructions')
    expect(safeHref('#shifts')).toBe('#shifts')
    expect(safeHref('elections.example.test/lookup')).toBe('elections.example.test/lookup')
  })

  it('rejects script-bearing schemes', () => {
    expect(safeHref('javascript:alert(1)')).toBeNull()
    expect(safeHref('JavaScript:alert(1)')).toBeNull()
    expect(safeHref('vbscript:msgbox(1)')).toBeNull()
    expect(safeHref('data:text/html,<script>alert(1)</script>')).toBeNull()
  })

  it('rejects the evasions a denylist would miss', () => {
    // Browsers strip leading C0 whitespace and control characters before
    // parsing the scheme, so these all dispatch as javascript: in practice.
    expect(safeHref('  javascript:alert(1)')).toBeNull()
    expect(safeHref('\njavascript:alert(1)')).toBeNull()
    expect(safeHref('\tjavascript:alert(1)')).toBeNull()
  })

  it('rejects empty and unparseable values', () => {
    expect(safeHref('')).toBeNull()
    expect(safeHref('   ')).toBeNull()
    expect(safeHref('http://[')).toBeNull()
  })
})

describe('isExternalHref', () => {
  it('is true only for off-site http(s)', () => {
    expect(isExternalHref('https://example.org')).toBe(true)
    expect(isExternalHref('/instructions')).toBe(false)
    expect(isExternalHref('mailto:a@b.c')).toBe(false)
  })
})
