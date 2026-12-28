import { describe, expect, it } from 'vitest'

import { formatBirthdateInput, splitBirthdateDigits } from './birthdate'

// Phone keypads may lack a slash key. Never guess a missing date boundary.
describe('a date of birth from a phone keypad', () => {
  it.each([
    ['04281972', '04/28/1972', 'a year typed in full'],
    ['4281972', '4/28/1972', 'no leading zero on the month'],
    ['12251960', '12/25/1960', 'two digits for month and day'],
    ['151960', '1/5/1960', 'no leading zeros at all'],
    ['122560', '12/25/60', 'a two-digit year'],
    ['42872', '4/28/72', 'a single-digit month and a two-digit year'],
  ])('reads %s as %s (%s)', (typed, expected) => {
    expect(formatBirthdateInput(typed)).toBe(expected)
  })

  it.each(['1850', '1960', ' 2400 ', '121960', '1121972', '11160', '042819721999'])('leaves %s visible for correction without inventing a date', (input) => {
    expect(formatBirthdateInput(input)).toBe(input.trim())
  })

  it('distinguishes January 12 from November 2 and January 2 from December 19', () => {
    expect(formatBirthdateInput('01121972')).toBe('01/12/1972')
    expect(formatBirthdateInput('11021972')).toBe('11/02/1972')
    expect(formatBirthdateInput('01021960')).toBe('01/02/1960')
    expect(formatBirthdateInput('12191960')).toBe('12/19/1960')
  })

  it('reads a year-first date, with or without separators', () => {
    expect(formatBirthdateInput('1960-12-25')).toBe('12/25/1960')
    expect(formatBirthdateInput('1960/12/25')).toBe('12/25/1960')
    expect(formatBirthdateInput('19601225')).toBe('12/25/1960')
  })

  it('does not collapse a year-first date while the day is still one digit', () => {
    expect(formatBirthdateInput('1960-12-2')).toBe('1960-12-2')
  })

  it.each([
    ['1/1/1960', '1/1/1960'],
    ['1/2/1960', '1/2/1960'],
    ['1/05/1960', '1/05/1960'],
    ['1-15-1960', '1/15/1960'],
    ['1.25.1960', '1/25/1960'],
    ['1/2/60', '1/2/60'],
    ['1/9/1960', '1/9/1960'],
    ['12/1/1960', '12/1/1960'],
  ])('keeps explicit month and day boundaries for %s on paste and while typing', (input, expected) => {
    expect(formatBirthdateInput(input)).toBe(expected)
    expect([...input].reduce((text, char) => formatBirthdateInput(text + char), '')).toBe(expected)
  })

  it('keeps a typed separator while the next part is still empty', () => {
    expect(formatBirthdateInput('1/')).toBe('1/')
    expect(formatBirthdateInput('1/2/')).toBe('1/2/')
  })

  it('normalizes explicit separators and spaces', () => {
    expect(formatBirthdateInput('04/28/1972')).toBe('04/28/1972')
    expect(formatBirthdateInput('4/28/1972')).toBe('4/28/1972')
    expect(formatBirthdateInput('04 28 1972')).toBe('04/28/1972')
    expect(formatBirthdateInput('04-28-1972')).toBe('04/28/1972')
  })

  it('does not erase malformed input from an optional field', () => {
    expect(formatBirthdateInput('')).toBe('')
    expect(formatBirthdateInput('/ /')).not.toBe('')
    expect(formatBirthdateInput('1//2/1960')).toBe('1//2/1960')
  })

  it('does not split an unfinished date into parts', () => {
    for (const digits of ['4', '428', '4281', '1225196']) {
      expect(splitBirthdateDigits(digits)).toBeNull()
      expect(formatBirthdateInput(digits)).toBe(digits)
    }
  })
})
