import { electionZone } from './config'

// One IANA zone per installation. The legacy eastern* function names remain
// for compatibility. All callers use the configured zone, including exports.
export const ELECTION_TZ = electionZone

/** Milliseconds to add to a UTC-interpreted wall time to get the true instant. */
function tzOffsetMs(at: Date, timeZone: string = ELECTION_TZ): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(at)

  const get = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)!.value)

  const asIfUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour') % 24, // some ICU builds render midnight as "24"
    get('minute'),
    get('second'),
  )

  return at.getTime() - asIfUtc
}

/**
 * Convert an local wall-clock time to the true UTC instant.
 *
 * Resolved in two passes because the offset itself depends on the instant we
 * are trying to find. The second pass only differs across a DST boundary.
 */
export function easternToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute = 0,
): Date {
  const wall = Date.UTC(year, month - 1, day, hour, minute)
  const firstGuess = tzOffsetMs(new Date(wall))
  const candidate = new Date(wall + firstGuess)
  const secondGuess = tzOffsetMs(candidate)
  return firstGuess === secondGuess ? candidate : new Date(wall + secondGuess)
}

/** Parse a `YYYY-MM-DD` date plus `HH:MM` local into a UTC instant. */
export function easternDateTimeToUtc(isoDate: string, hhmm: string): Date {
  const [y, m, d] = isoDate.split('-').map(Number)
  const [hh, mm] = hhmm.split(':').map(Number)
  return easternToUtc(y, m, d, hh, mm)
}

const DATE_FMT = new Intl.DateTimeFormat('en-US', {
  timeZone: ELECTION_TZ,
  weekday: 'long',
  month: 'long',
  day: 'numeric',
  year: 'numeric',
})

const SHORT_DATE_FMT = new Intl.DateTimeFormat('en-US', {
  timeZone: ELECTION_TZ,
  weekday: 'short',
  month: 'short',
  day: 'numeric',
})

const TIME_FMT = new Intl.DateTimeFormat('en-US', {
  timeZone: ELECTION_TZ,
  hour: 'numeric',
  minute: '2-digit',
})

/** "Monday, October 19, 2026" */
export function formatElectionDate(at: Date): string {
  return DATE_FMT.format(at)
}

/** "Mon, Oct 19" */
export function formatShortDate(at: Date): string {
  return SHORT_DATE_FMT.format(at)
}

/** "9:00 AM" — with noon and midnight spelled out, as the shift sheets do. */
export function formatElectionTime(at: Date): string {
  const formatted = TIME_FMT.format(at)
  if (formatted === '12:00 PM') return 'Noon'
  if (formatted === '12:00 AM') return 'Midnight'
  return formatted
}

/** "9:00 AM - Noon" */
export function formatShiftRange(startsAt: Date, endsAt: Date): string {
  return `${formatElectionTime(startsAt)} – ${formatElectionTime(endsAt)}`
}

/** `YYYY-MM-DD` for an instant, in local time. */
export function easternDateKey(at: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: ELECTION_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at)
  return parts
}

/** mm/dd/yyyy — the birthday format the registration form specifies. */
export function formatUsDate(value: string): string {
  const [y, m, d] = value.split('-')
  return `${m}/${d}/${y}`
}

/**
 * The local wall-clock time of an instant, expressed as a Date whose UTC
 * fields read as that wall-clock time. Spreadsheets have no time zones, so this
 * is what makes a 7:00 AM Election Day shift show as 7:00 AM in Excel.
 */
export function easternWallClock(at: Date): Date {
  return new Date(at.getTime() - tzOffsetMs(at))
}

/** A `YYYY-MM-DD` calendar date as midnight UTC, for spreadsheet date cells. */
export function calendarDate(value: string): Date {
  const [y, m, d] = value.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d))
}
