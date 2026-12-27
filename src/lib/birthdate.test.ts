import { describe, expect, it } from 'vitest'

import { formatBirthdateInput, splitBirthdateDigits } from './birthdate'

/**
 * A volunteer wrote in to say the registration form would not let her type the
 * slash between month, day and year of her date of birth. She was on a phone:
 * a numeric field opens the number keypad, which has no slash key. So the field
 * has to read a plain run of digits.
 */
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

  it('does not read a three-digit year as a birth year', () => {
    // 11, 2, 1, 9, 7, 2 — the greedy reading is 11/21/972, which is not a day
    // anybody was born on. The day is one digit and the year is 1972.
    expect(formatBirthdateInput('1121972')).toBe('11/2/1972')
  })

  it('keeps the date while a full year is still being typed', () => {
    // 12/25/1960 typed digit by digit. The seventh digit must not collapse the
    // day to 12/2/5196 and then jump back.
    const seen = ['1', '12', '122', '1225', '12251', '122519', '1225196', '12251960'].map(
      (digits) => formatBirthdateInput(digits),
    )
    expect(seen).toEqual(['1', '12', '12/2', '12/25', '12/25/1', '12/25/19', '12/25/196', '12/25/1960'])
  })

  it('reads a year-first date, with or without separators', () => {
    expect(formatBirthdateInput('1960-12-25')).toBe('12/25/1960')
    expect(formatBirthdateInput('1960/12/25')).toBe('12/25/1960')
    expect(formatBirthdateInput('19601225')).toBe('12/25/1960')
  })

  it('does not collapse a year-first date while the day is still one digit', () => {
    expect(formatBirthdateInput('1960-12-2')).toBe('1960-12-2')
  })

  it('ignores slashes and spaces, so typing them changes nothing', () => {
    expect(formatBirthdateInput('04/28/1972')).toBe('04/28/1972')
    expect(formatBirthdateInput('4/28/1972')).toBe('4/28/1972')
    expect(formatBirthdateInput('04 28 1972')).toBe('04/28/1972')
    expect(formatBirthdateInput('04-28-1972')).toBe('04/28/1972')
  })

  it('holds eight digits and no more', () => {
    expect(formatBirthdateInput('042819721999')).toBe('04/28/1972')
  })

  it('says nothing back when there is nothing to say', () => {
    expect(formatBirthdateInput('')).toBe('')
    expect(formatBirthdateInput('/ /')).toBe('')
  })

  it('hands back the parts it could read while the rest is unfinished', () => {
    expect(splitBirthdateDigits('4')).toEqual(['4', '', ''])
    expect(splitBirthdateDigits('428')).toEqual(['4', '28', ''])
    expect(splitBirthdateDigits('4281')).toEqual(['4', '28', '1'])
  })
})
