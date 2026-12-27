import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { FIELD_LABEL, fieldNames } from './rejections'
import { registrationSchema } from '@/lib/validation'

/**
 * The privacy property, tested directly.
 *
 * A rejected registration holds a real person's date of birth, home address and
 * phone number. This table exists to count which fields fail, and there is no
 * version of that job which requires keeping any of it — so the test is not
 * "does it usually avoid values", it is "can a value reach the row at all".
 */
const FICTIONAL_ENTRY = {
  firstName: 'Testperson',
  lastName: 'Exampleton',
  birthdate: 'not-a-date',
  street: '100 Fictional Way',
  city: 'Sample City',
  state: 'ZZ',
  postalCode: '00000',
  cellPhone: '202-555-0101',
  email: 'invalid-address',
  precinct: '99999999999',
  confirmedResidentVoter: 'on',
  confirmedEligibility: 'on',
  servedBefore: 'no',
}

describe('what a rejection records', () => {
  const parsed = registrationSchema.safeParse(FICTIONAL_ENTRY)

  it('the sample really is rejected, or this test proves nothing', () => {
    expect(parsed.success).toBe(false)
  })

  it('names the fields that failed', () => {
    if (parsed.success) return
    const fields = fieldNames(parsed.error)
    expect(fields).toContain('birthdate')
    expect(fields).toContain('email')
    expect(fields).toContain('precinct')
  })

  it('records nothing the person typed', () => {
    if (parsed.success) return
    const recorded = JSON.stringify(fieldNames(parsed.error))

    // Every value from the submission, including the ones that were fine.
    for (const value of Object.values(FICTIONAL_ENTRY)) {
      if (value.length < 3) continue
      expect(recorded).not.toContain(value)
    }
  })

  it('records no address, phone number or date', () => {
    if (parsed.success) return
    const recorded = fieldNames(parsed.error).join(' ')
    expect(recorded).not.toMatch(/\d{3}[-.]?\d{3}[-.]?\d{4}/) // phone
    expect(recorded).not.toMatch(/\d{5}/) // ZIP
    expect(recorded).not.toMatch(/@/) // email
    expect(recorded).not.toMatch(/\d{1,2}\/\d{1,2}\/\d{2,4}/) // date
  })

  it('folds a whole-form error into one name rather than dropping it', () => {
    const error = new z.ZodError([
      { code: 'custom', path: [], message: 'something about the form' },
    ])
    expect(fieldNames(error)).toEqual(['_form'])
  })

  it('does not repeat a field that failed twice', () => {
    const error = new z.ZodError([
      { code: 'custom', path: ['precinct'], message: 'a' },
      { code: 'custom', path: ['precinct'], message: 'b' },
    ])
    expect(fieldNames(error)).toEqual(['precinct'])
  })
})

describe('the admin summary', () => {
  it('has a readable name for every field the registration form has', () => {
    const shape = Object.keys(registrationSchema.shape)
    for (const field of shape) {
      expect(FIELD_LABEL[field], `no label for ${field}`).toBeTruthy()
    }
  })
})
