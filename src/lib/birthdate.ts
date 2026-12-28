/** A keypad date in month, day, year order. Never guess between two readings. */
type BirthdateParts = [month: string, day: string, year: string]

export function splitBirthdateDigits(digits: string): BirthdateParts | null {
  // Four digits might be a bare year. Never turn 1850 into 1/8/50.
  if (!/^\d{5,8}$/.test(digits)) return null
  if (digits.length === 8) {
    // 19 and 20 cannot be months. Accept compact ISO as well as MMDDYYYY.
    return /^(?:19|20)/.test(digits)
      ? [digits.slice(4, 6), digits.slice(6), digits.slice(0, 4)]
      : [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4)]
  }

  // Support earlier phone entries with omitted zeros or two-digit years only
  // when one split is possible. 1121972 could mean January 12 or November 2.
  let candidate: BirthdateParts | null = null
  for (const m of [1, 2]) {
    for (const d of [1, 2]) {
      const month = digits.slice(0, m)
      const day = digits.slice(m, m + d)
      const year = digits.slice(m + d)
      if (Number(month) < 1 || Number(month) > 12 || Number(day) < 1 || Number(day) > 31) continue
      if (year.length !== 2 && !/^(?:19|20)\d{2}$/.test(year)) continue
      if (candidate) return null
      candidate = [month, day, year]
    }
  }
  return candidate
}

/** Keep explicit component boundaries the same in the browser and on the server. */
export function normalizeBirthdateSeparators(input: string): string {
  const value = input.trim().replace(/\s*[/.-]\s*/g, '/')
  return /^\d{1,4}\s+\d{1,2}\s+\d{1,4}$/.test(value) ? value.replace(/\s+/g, '/') : value
}

/** Preserve incomplete or ambiguous input for correction instead of truncating it. */
export function formatBirthdateInput(input: string): string {
  const value = normalizeBirthdateSeparators(input)
  if (/^\d+$/.test(value)) return splitBirthdateDigits(value)?.join('/') ?? value
  const iso = value.match(/^(\d{4})\/(\d{2})\/(\d{2})$/)
  if (iso) return `${iso[2]}/${iso[3]}/${iso[1]}`
  if (/^\d{4}\//.test(value)) return input.trim()
  return value
}
