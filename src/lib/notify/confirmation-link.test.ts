import { describe, expect, it } from 'vitest'

import { needsFreshConfirmationLink } from './confirmation-link'

const now = new Date('2026-10-15T18:00:00.000Z')

describe('needsFreshConfirmationLink', () => {
  it('asks for a new link when none is stored', () => {
    expect(needsFreshConfirmationLink(null, now)).toBe(true)
    expect(needsFreshConfirmationLink(undefined, now)).toBe(true)
  })

  it('asks for a new link when the old one was used or has expired', () => {
    expect(
      needsFreshConfirmationLink(
        { usedAt: new Date('2026-10-15T17:00:00.000Z'), expiresAt: new Date('2026-10-22T18:00:00.000Z') },
        now,
      ),
    ).toBe(true)
    expect(
      needsFreshConfirmationLink(
        { usedAt: null, expiresAt: new Date('2026-10-15T18:00:00.000Z') },
        now,
      ),
    ).toBe(true)
  })

  it('keeps a link that is unused and still inside its 7 days', () => {
    expect(
      needsFreshConfirmationLink(
        { usedAt: null, expiresAt: new Date('2026-10-22T18:00:00.000Z') },
        now,
      ),
    ).toBe(false)
  })
})
