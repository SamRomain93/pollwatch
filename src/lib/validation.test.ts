import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { activationSchema, calendarBirthdate, resetCompleteSchema, signInSchema, contactSchema, registrationSchema, volunteerCreateSchema } from './validation'

const paperSignup = {
  firstName: 'Demo',
  lastName: 'Volunteer',
  birthdate: '01/01/1970',
  street: '200 Fictional Way',
  city: 'Sample City',
  state: 'ZZ',
  postalCode: '00000',
  cellPhone: '2025550101',
  email: 'volunteer@example.test',
  precinct: '001',
  confirmedResidentVoter: 'on',
  confirmedEligibility: 'on',
}

describe('the paper signup form', () => {
  it('accepts the experience dropdown left on its default', () => {
    // The default option submits "", not undefined. `.optional()` alone rejects
    // it, which made every untouched submission fail with a type error against
    // a question that is not even required.
    const parsed = volunteerCreateSchema.safeParse({ ...paperSignup, servedBefore: '' })
    expect(parsed.success).toBe(true)
    if (parsed.success) expect(parsed.data.servedBefore).toBeNull()
  })

  it('accepts the field being absent entirely', () => {
    const parsed = volunteerCreateSchema.safeParse(paperSignup)
    expect(parsed.success).toBe(true)
    if (parsed.success) expect(parsed.data.servedBefore).toBeNull()
  })

  it('still records a real answer', () => {
    const yes = volunteerCreateSchema.safeParse({ ...paperSignup, servedBefore: 'yes' })
    expect(yes.success && yes.data.servedBefore).toBe(true)
    const no = volunteerCreateSchema.safeParse({ ...paperSignup, servedBefore: 'no' })
    expect(no.success && no.data.servedBefore).toBe(false)
  })

  it('rejects an answer that is neither', () => {
    expect(volunteerCreateSchema.safeParse({ ...paperSignup, servedBefore: 'maybe' }).success).toBe(
      false,
    )
  })

  it('still requires both eligibility confirmations', () => {
    const missing = { ...paperSignup, confirmedEligibility: undefined }
    expect(volunteerCreateSchema.safeParse(missing).success).toBe(false)
  })

  it('records optional recruiting roles as false when left unticked', () => {
    const parsed = volunteerCreateSchema.safeParse(paperSignup)
    expect(parsed.success && parsed.data.cityManager).toBe(false)
    expect(parsed.success && parsed.data.multiPollingPlaceManager).toBe(false)
  })

  it('records optional recruiting roles when ticked', () => {
    const parsed = volunteerCreateSchema.safeParse({
      ...paperSignup,
      cityManager: 'on',
      multiPollingPlaceManager: 'on',
    })
    expect(parsed.success && parsed.data.cityManager).toBe(true)
    expect(parsed.success && parsed.data.multiPollingPlaceManager).toBe(true)
  })
})

/** contactSchema is the registration shape minus identity and eligibility. */
function contactOnly() {
  const { birthdate, confirmedResidentVoter, confirmedEligibility, ...contact } = paperSignup
  void birthdate
  void confirmedResidentVoter
  void confirmedEligibility
  return contact
}

describe('contactSchema', () => {
  it('accepts an empty apartment', () => {
    const parsed = contactSchema.safeParse({ ...contactOnly(), apartment: '' })
    expect(parsed.success).toBe(true)
    if (parsed.success) expect(parsed.data.apartment).toBeNull()
  })

  it('normalises the things scope compares on', () => {
    const parsed = contactSchema.safeParse({ ...contactOnly(), state: 'zz', precinct: '001a' })
    expect(parsed.success && parsed.data.state).toBe('ZZ')
    expect(parsed.success && parsed.data.precinct).toBe('001A')
  })

  it('carries recruiting roles for the admin edit path', () => {
    // Edit is the only route for flagging anyone who registered before the
    // roles question existed — re-registration deliberately does not overwrite
    // the row. Unticked (absent) must read false, same convention as create.
    const unticked = contactSchema.safeParse(contactOnly())
    expect(unticked.success && unticked.data.cityManager).toBe(false)
    expect(unticked.success && unticked.data.multiPollingPlaceManager).toBe(false)
    const ticked = contactSchema.safeParse({
      ...contactOnly(),
      cityManager: 'on',
      multiPollingPlaceManager: 'on',
    })
    expect(ticked.success && ticked.data.cityManager).toBe(true)
    expect(ticked.success && ticked.data.multiPollingPlaceManager).toBe(true)
  })
})

describe('the age check', () => {
  const parse = (birthdate: string) =>
    volunteerCreateSchema.safeParse({ ...paperSignup, birthdate }).success

  async function installation(zone: string) {
    vi.resetModules()
    vi.stubEnv('NEXT_PUBLIC_TIME_ZONE', zone)
    vi.useFakeTimers({ toFake: ['Date'] })
    return import('./validation')
  }

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  it.each([
    ['America/New_York', '2008-12-28', '2026-12-28T05:00:00Z'],
    ['America/Los_Angeles', '2008-07-15', '2026-07-15T07:00:00Z'],
    ['Pacific/Honolulu', '2009-01-01', '2027-01-01T10:00:00Z'],
    ['Pacific/Guam', '2008-07-15', '2026-07-14T14:00:00Z'],
    ['America/New_York', '2008-02-29', '2026-03-01T05:00:00Z'],
  ])('uses %s midnight for the legacy age check on %s', async (zone, birthdate, midnight) => {
    const forms = await installation(zone)
    const record = { ...paperSignup, birthdate, servedBefore: 'no' }
    vi.setSystemTime(Date.parse(midnight) - 1)
    // Configurable intake checks the date, not a nationwide age requirement.
    expect(forms.calendarBirthdate.parse(birthdate)).toBe(birthdate)
    expect(forms.registrationSchema.safeParse(record).success).toBe(false)
    expect(forms.volunteerCreateSchema.safeParse(record).success).toBe(false)
    vi.setSystemTime(Date.parse(midnight))
    expect(forms.registrationSchema.parse(record).birthdate).toBe(birthdate)
    expect(forms.volunteerCreateSchema.parse(record).birthdate).toBe(birthdate)
  })

  it('uses the same local New Year for future dates, two-digit years and the 120-year limit', async () => {
    const { calendarBirthdate } = await installation('Pacific/Honolulu')
    const midnight = Date.parse('2027-01-01T10:00:00Z')
    vi.setSystemTime(midnight - 1)
    expect(calendarBirthdate.safeParse('2027-01-01').success).toBe(false)
    expect(calendarBirthdate.parse('01/01/27')).toBe('1927-01-01')
    expect(calendarBirthdate.parse('1907-01-01')).toBe('1907-01-01')
    vi.setSystemTime(midnight)
    expect(calendarBirthdate.parse('2027-01-01')).toBe('2027-01-01')
    expect(calendarBirthdate.safeParse('01/01/27').success).toBe(false)
    expect(calendarBirthdate.parse('01/01/1927')).toBe('1927-01-01')
    expect(calendarBirthdate.parse('01/01/2027')).toBe('2027-01-01')
    expect(calendarBirthdate.safeParse('1907-01-01').success).toBe(false)
  })

  it('requires a full year until the older reading reaches the 120-year limit', async () => {
    const { calendarBirthdate, registrationSchema } = await installation('America/Chicago')
    const midnight = Date.parse('2027-01-02T06:00:00Z')
    vi.setSystemTime(midnight - 1)
    for (const birthdate of ['01/02/07', '010207', '1/2/07', '01/01/27']) {
      expect(calendarBirthdate.safeParse(birthdate).success).toBe(false)
      expect(registrationSchema.shape.birthdate.safeParse(birthdate).success).toBe(false)
    }
    expect(calendarBirthdate.parse('1907-01-02')).toBe('1907-01-02')
    expect(calendarBirthdate.parse('2007-01-02')).toBe('2007-01-02')
    expect(calendarBirthdate.parse('2008-01-02')).toBe('2008-01-02')
    vi.setSystemTime(midnight)
    expect(calendarBirthdate.safeParse('1907-01-02').success).toBe(false)
    expect(calendarBirthdate.parse('01/02/07')).toBe('2007-01-02')
    expect(registrationSchema.shape.birthdate.parse('010207')).toBe('2007-01-02')
  })

  it('accepts an ordinary adult', () => {
    expect(parse('01/01/1970')).toBe(true)
  })

  it('refuses an implausible year', () => {
    expect(parse('01/01/1850')).toBe(false)
  })
})

describe('dates people actually type', () => {
  // Freeze the reference date for examples that use a two-digit year.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-07-01T12:00:00Z'))
  })
  afterEach(() => { vi.useRealTimers() })
  const parse = (birthdate: string) => volunteerCreateSchema.safeParse({ ...paperSignup, birthdate })

  it.each([
    ['12/25/1960', 'the documented format'],
    ['1/5/1960', 'no leading zeros'],
    ['1960-12-25', 'what a date picker or autofill produces'],
    ['12-25-1960', 'dashes'],
    ['12.25.1960', 'dots'],
    ['12 / 25 / 1960', 'spaces around the slashes'],
    ['01/05/60', 'a two-digit year'],
    ['12251960', 'a phone number keypad, which has no slash key'],
    ['122560', 'a keypad and a two-digit year'],
    ['4281972', 'a keypad, with no leading zero on the month'],
    ['151960', 'a keypad, no leading zero on month or day'],
    ['1/5/60', 'month, day and a two-digit year, without padding'],
    ['42872', 'a keypad date with a two-digit year'],
    ['19601225', 'year, month and day with no separators'],
    ['1960/12/25', 'year first, with slashes'],
  ])('accepts %s (%s)', (input) => {
    expect(parse(input).success).toBe(true)
  })

  it('reads them all as the same day', () => {
    for (const input of ['12/25/1960', '12-25-1960', '1960-12-25', '12.25.1960', '12251960', '19601225']) {
      const r = parse(input)
      expect(r.success && r.data.birthdate).toBe('1960-12-25')
    }
  })

  it('reads a short year without padding', () => {
    const r = parse('1/5/60')
    expect(r.success && r.data.birthdate).toBe('1960-01-05')
  })

  it.each(['1 2 1960', '1 02 1960', '1 / 2 / 1960', '1960 01 02'])('preserves January 2 in %s', (value) => {
    const parsed = parse(value)
    expect(parsed.success && parsed.data.birthdate).toBe('1960-01-02')
  })

  it.each(['0000', '1850', ' 1850 ', '1800', '1890', '1960', '1972', '2400', '9999'])('never turns a bare year %s into a birthday', (value) => {
    expect(calendarBirthdate.safeParse(value).success).toBe(false)
    expect(parse(value).success).toBe(false)
    expect(registrationSchema.shape.birthdate.safeParse(value).success).toBe(false)
  })

  it.each(['1121972', '121960', '11160', ' 010219601 ', '1//2/1960', '/1/2/1960', '1/2/1960/'])('asks for a complete unambiguous date instead of guessing %s', (value) => {
    expect(calendarBirthdate.safeParse(value).success).toBe(false)
    expect(parse(value).success).toBe(false)
  })

  it.each([
    ['01121972', '1972-01-12'], ['11021972', '1972-11-02'],
    ['01021960', '1960-01-02'], ['12191960', '1960-12-19'],
    ['1/12/1972', '1972-01-12'], ['11/2/1972', '1972-11-02'],
    ['1/2/1960', '1960-01-02'], ['12/19/60', '1960-12-19'],
  ])('distinguishes the explicit date %s', (value, iso) => {
    expect(calendarBirthdate.parse(value)).toBe(iso)
  })

  it('still refuses a date that does not exist', () => {
    expect(parse('2/30/1960').success).toBe(false)
    expect(parse('13/01/1960').success).toBe(false)
  })

  it('still refuses something that is not a date', () => {
    expect(parse('Dec 25 1960').success).toBe(false)
    expect(parse('').success).toBe(false)
    expect(parse('sometime in 1960').success).toBe(false)
  })
})

describe('precinct, as people write it', () => {
  const parse = (precinct: string) => volunteerCreateSchema.safeParse({ ...paperSignup, precinct })

  it.each(['101', 'Precinct 101', 'precinct 101', 'Prec. 101', '#101', ' 101 '])(
    'accepts %s',
    (input) => {
      const r = parse(input)
      expect(r.success).toBe(true)
      if (r.success) expect(r.data.precinct).toBe('101')
    },
  )

  it('still requires one', () => {
    expect(parse('').success).toBe(false)
  })

  it('explains itself when the value is implausible', () => {
    const r = parse('99999999999')
    expect(r.success).toBe(false)
    // Not Zod's own "Too big: expected string to have <=10 characters", which
    // tells a volunteer nothing they can act on.
    if (!r.success) expect(r.error.issues[0].message).toMatch(/precinct number/i)
  })
})

describe('public registration precinct', () => {
  const reg = (precinct?: string) =>
    registrationSchema.safeParse({ ...paperSignup, servedBefore: 'no', precinct })

  it.each(['', '   ', 'not sure', "I don't know my precinct", 'unknown'])(
    'lets %j through with no precinct instead of blocking the sign-up',
    (input) => {
      const r = reg(input)
      expect(r.success).toBe(true)
      if (r.success) expect(r.data.precinct).toBeNull()
    },
  )

  it('accepts the field being absent', () => {
    const r = reg(undefined)
    expect(r.success).toBe(true)
    if (r.success) expect(r.data.precinct).toBeNull()
  })

  it('still normalises a real precinct', () => {
    const r = reg('Precinct 101')
    expect(r.success && r.data.precinct).toBe('101')
  })

  it('still refuses an implausibly long number with a useful message', () => {
    const r = reg('99999999999')
    expect(r.success).toBe(false)
    if (!r.success) expect(r.error.issues[0].message).toMatch(/precinct number/i)
  })
})

it('uses the same new password limits at activation and reset, not when verifying older logins', () => {
  const fields = (password: string) => ({ token: 'fixture-token', username: 'demo', password, confirmPassword: password })
  for (const schema of [activationSchema, resetCompleteSchema]) {
    for (const value of ['abcdefghij1', ' abcdefghij1 ', 'abcde123456\0', 'abcde123456789'.padEnd(44, 'é')]) {
      expect(schema.safeParse(fields(value)).success).toBe(false)
    }
    expect(schema.safeParse(fields('abcde1234567')).success).toBe(true)
    expect(schema.safeParse(fields('a1' + 'é'.repeat(35))).success).toBe(true)
  }
  expect(signInSchema.safeParse(fields('abcdefghij1')).success).toBe(true)
})
