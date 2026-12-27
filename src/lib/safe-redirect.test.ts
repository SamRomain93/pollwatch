import { describe, expect, it } from 'vitest'

import { safeRedirect } from './safe-redirect'

const FALLBACK = '/polling-locations'

describe('safeRedirect', () => {
  it('keeps the page a volunteer was actually heading to', () => {
    expect(safeRedirect('/my-shifts')).toBe('/my-shifts')
    expect(safeRedirect('/polling-locations/2026-general/election-day/example-hall')).toBe(
      '/polling-locations/2026-general/election-day/example-hall',
    )
    expect(safeRedirect('/admin?reset=1')).toBe('/admin?reset=1')
    expect(safeRedirect('/help#backup')).toBe('/help#backup')
  })

  it('refuses anything that leaves the site', () => {
    expect(safeRedirect('https://evil.example')).toBe(FALLBACK)
    expect(safeRedirect('//evil.example')).toBe(FALLBACK)
    expect(safeRedirect('javascript:alert(1)')).toBe(FALLBACK)
  })

  it('refuses backslashes, which browsers read as slashes', () => {
    // Starts with a single "/", so a naive check passes it — and the browser
    // then treats it as protocol-relative and leaves the site.
    expect(safeRedirect('/\\evil.example')).toBe(FALLBACK)
    expect(safeRedirect('\\\\evil.example')).toBe(FALLBACK)
    expect(safeRedirect('/\\/evil.example')).toBe(FALLBACK)
    expect(safeRedirect('/path\\to\\thing')).toBe(FALLBACK)
  })

  it('refuses control characters, which are stripped before parsing', () => {
    // Written as escapes rather than literals so the file itself stays clean.
    const TAB = String.fromCharCode(9)
    const NEWLINE = String.fromCharCode(10)
    const CR = String.fromCharCode(13)
    const NUL = String.fromCharCode(0)

    expect(safeRedirect(`/${TAB}//evil.example`)).toBe(FALLBACK)
    expect(safeRedirect(`/${NEWLINE}//evil.example`)).toBe(FALLBACK)
    expect(safeRedirect(`/${CR}//evil.example`)).toBe(FALLBACK)
    expect(safeRedirect(`/${NUL}//evil.example`)).toBe(FALLBACK)
  })

  it('refuses nothing at all', () => {
    expect(safeRedirect('')).toBe(FALLBACK)
    expect(safeRedirect(null)).toBe(FALLBACK)
    expect(safeRedirect(undefined)).toBe(FALLBACK)
    expect(safeRedirect(42)).toBe(FALLBACK)
  })
})
