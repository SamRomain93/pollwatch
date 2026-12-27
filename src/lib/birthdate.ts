/**
 * A date of birth as a phone keypad produces it.
 *
 * The field asks for mm/dd/yyyy, but the number keypad a phone shows for a
 * numeric field has no slash key — so what arrives is a solid run of digits:
 * 4281972 for 4/28/1972, or 04281972 for 04/28/1972. A volunteer wrote in to
 * say the form would not let her type the slash between month, day and year.
 * This is what reads what the keypad could actually produce.
 *
 * The split is month-first and greedy, with one correction: a reading that
 * leaves a three-digit year is only kept when the alternative is worse, so
 * 1121972 reads as 11/2/1972 rather than 11/21/972. A three-digit year is
 * nobody's birthday, and a year of 5196 is not a birth year either.
 */

/** Years that could belong to a living volunteer. */
const PLAUSIBLE_YEAR = /^(?:19|20)\d{2}$/

/** Months run 01-12, so a leading 2-9 is a month on its own: 4/28/1972. */
function monthLength(digits: string): number {
  if (digits.length >= 2 && Number(digits.slice(0, 2)) > 12) return 1
  return 2
}

/** Days run 01-31, so a two-digit day is anything up to 31. */
function greedyDayLength(rest: string): number {
  if (rest.length >= 2 && Number(rest.slice(0, 2)) > 31) return 1
  return Math.min(rest.length, 2)
}

/**
 * Split a run of digits into month, day and year parts.
 *
 * Returned as strings, padded or not: the caller decides what is a valid date.
 * A part with nothing left in it comes back empty, which is what mid-typing
 * looks like.
 */
export function splitBirthdateDigits(input: string): [string, string, string] {
  const digits = input.replace(/\D/g, '')
  const month = digits.slice(0, monthLength(digits))
  const rest = digits.slice(month.length)
  if (rest === '') return [month, '', '']

  const greedy = greedyDayLength(rest)
  const alternative = rest.slice(1)
  const dayLength =
    rest.length - greedy === 3 && PLAUSIBLE_YEAR.test(alternative) ? 1 : greedy

  return [month, rest.slice(0, dayLength), rest.slice(dayLength)]
}

/**
 * A finished year-first date, the shape a date picker or a paste produces.
 *
 * `1960-12-25` and `19601225` are the same day. Eight digits that start with
 * 19 or 20 cannot be month-first (there is no month 19), so they are read as
 * year, month, day. A separated year is only rewritten once month and day are
 * both two digits, so typing `1960-12-2` on the way to `1960-12-25` is not
 * collapsed early.
 */
function formatYearFirst(input: string): string | null {
  const compact = input.trim().replace(/\s+/g, '')
  const separated = compact.match(/^((?:19|20)\d{2})[/\-.](\d{2})[/\-.](\d{2})$/)
  if (separated) {
    const [, year, month, day] = separated
    if (Number(month) >= 1 && Number(month) <= 12 && Number(day) >= 1 && Number(day) <= 31) {
      return `${month}/${day}/${year}`
    }
  }
  if (/^(?:19|20)\d{2}[/\-.]/.test(compact)) return compact

  const digits = compact.replace(/\D/g, '')
  if (digits.length === 8 && /^(?:19|20)/.test(digits)) {
    const month = Number(digits.slice(4, 6))
    const day = Number(digits.slice(6, 8))
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${digits.slice(4, 6)}/${digits.slice(6, 8)}/${digits.slice(0, 4)}`
    }
  }
  return null
}

/**
 * The value the date-of-birth field shows while somebody types.
 *
 * Slashes arrive on their own, so a person on a keypad with no slash key can
 * still see the date they mean: 4, 2, 8, 1, 9, 7, 2 reads back 4/28/1972.
 * A pasted `1960-12-25` or `19601225` is shown back as month, day, year.
 */
export function formatBirthdateInput(input: string): string {
  const yearFirst = formatYearFirst(input)
  if (yearFirst !== null) return yearFirst

  const digits = input.replace(/\D/g, '').slice(0, 8)
  if (digits === '') return ''
  return splitBirthdateDigits(digits)
    .filter((part) => part !== '')
    .join('/')
}
