import { describe, expect, it } from 'vitest'
import { buildInviteEmail } from './invite-copy'

const base = 'https://example.test'
const contact = { email: 'v@example.test', firstName: '<Pat>', election: 'General & Special' }

describe('election invitation email', () => {
  it('sends a volunteer activation link only when there is a volunteer activation token', () => {
    const email = buildInviteEmail(base, contact, 'test_opaque-token')
    expect(email.text).toContain(`${base}/sign-in/activate?token=test_opaque-token`)
    expect(email.text).toContain(`${base}/availability`)
    expect(email.text).not.toContain('/sign-in/reset')
    expect(email.html).toContain('&lt;Pat&gt;')
    expect(email.html).toContain('General &amp; Special')
    expect(email.text).toContain('not a shift assignment')
  })
  it('returns an activated volunteer to availability without issuing tokens', () => {
    const email = buildInviteEmail(base, contact)
    expect(email.text).toContain(`${base}/availability`)
    expect(email.text).not.toContain('token=')
  })
})
