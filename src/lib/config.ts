import { validPublicPhone } from './tel'

// Only public build settings belong here. Next requires literal env references.
function setting(
  settingName: string,
  value: string | undefined,
  fallback: string,
  allowed?: RegExp,
) {
  const text = value?.trim() || fallback
  if (text.length > 400 || /[\r\n<>]/.test(text) || (allowed && !allowed.test(text))) {
    throw new Error(`Check NEXT_PUBLIC_${settingName}`)
  }
  return text
}

const lookup = setting('PRECINCT_URL', process.env.NEXT_PUBLIC_PRECINCT_URL, '/contact')
if (
  lookup !== '/contact' &&
  (!URL.canParse(lookup) ||
    new URL(lookup).protocol !== 'https:' ||
    new URL(lookup).username ||
    new URL(lookup).password)
) {
  throw new Error('Use an HTTPS address for NEXT_PUBLIC_PRECINCT_URL')
}
export const electionZone = setting(
  'TIME_ZONE',
  process.env.NEXT_PUBLIC_TIME_ZONE,
  'America/New_York',
)
try {
  new Intl.DateTimeFormat('en-US', { timeZone: electionZone })
} catch {
  throw new Error('Use an IANA zone for NEXT_PUBLIC_TIME_ZONE')
}
export const EXAMPLE_CONTACT = 'organizers@example.test'
export const ORG = {
  name: setting(
    'ORG_NAME',
    process.env.NEXT_PUBLIC_ORG_NAME,
    'Example Observer Team',
    /^[^"\\,;:]+$/,
  ),
  jurisdiction: setting('JURISDICTION', process.env.NEXT_PUBLIC_JURISDICTION, 'Example County'),
  state: setting('ORG_STATE', process.env.NEXT_PUBLIC_ORG_STATE, '', /^(?:[a-z]{2})?$/i).toUpperCase(),
  email: setting(
    'ORG_EMAIL',
    process.env.NEXT_PUBLIC_ORG_EMAIL,
    EXAMPLE_CONTACT,
    /^[\w.+-]+@[\w.-]+\.[a-z]{2,}$/i,
  ),
  phone: setting(
    'ORG_PHONE',
    process.env.NEXT_PUBLIC_ORG_PHONE,
    '',
  ),
  precinctLookupUrl: lookup,
  eligibility: setting(
    'ELIGIBILITY',
    process.env.NEXT_PUBLIC_ELIGIBILITY,
    'I meet the organizer’s published eligibility requirements for this election.',
  ),
} as const
if (ORG.phone && (ORG.phone.length > 25 || !validPublicPhone(ORG.phone))) {
  throw new Error('Check NEXT_PUBLIC_ORG_PHONE: use a ten-digit number with area code, or leave blank.')
}

/**
 * Election-specific dates, shift windows and designation deadlines now live in
 * the `elections` table, seeded from the selected data directory. Each cycle is a
 * data entry rather than a code change. What stays here is what does not vary
 * between elections.
 */

export const SHIFT_SLOTS = ['primary', 'backup'] as const

export type ShiftSlot = (typeof SHIFT_SLOTS)[number]

export const SLOT_LABEL: Record<ShiftSlot, string> = {
  primary: 'Poll watcher',
  backup: 'Backup',
}

/**
 * A backup cannot be claimed until the poll watcher slot on that shift is
 * taken.
 *
 * During recruitment, offering both at once lets someone pick the backup and
 * feel signed up without having committed to standing a watch — and a shift
 * with a backup and no poll watcher is worse than an empty one, because it
 * looks half covered. A backup is a substitute, so there has to be somebody to
 * substitute for.
 *
 * A rule rather than a setting: it needs no switch to remember to flip once
 * recruitment picks up, because it stops applying by itself the moment a shift
 * has its poll watcher.
 */
export function backupAvailable(primaryTaken: boolean): boolean {
  return primaryTaken
}

/**
 * Reminders fire this many days before a shift.
 *
 * A week ahead to get it in the diary, two days ahead while there is still time
 * to arrange cover, and the day before as the final nudge. Each offset needs a
 * matching label in `reminder_kind` — the pair is what makes the send idempotent.
 */
export const REMINDER_OFFSETS_DAYS = [7, 2, 1] as const

/**
 * The reminder schedule in plain English, e.g. "a week before, two days before,
 * and the day before".
 *
 * Derived rather than written out, because it already went stale once: the
 * offsets changed from [7, 1] to [7, 2, 1] and the sentence on My Shifts kept
 * promising two reminders. Anything user-facing that describes this schedule
 * should call this, so the promise and the cron cannot disagree.
 */
/** Prose spells out small numbers; "2 days before" reads like a spreadsheet. */
const NUMBER_WORDS = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
]
const spell = (n: number) => NUMBER_WORDS[n] ?? String(n)

export function describeReminderSchedule(
  offsets: readonly number[] = REMINDER_OFFSETS_DAYS,
): string {
  const phrases = [...offsets]
    .sort((a, b) => b - a)
    .map((days) => {
      if (days === 1) return 'the day before'
      if (days === 7) return 'a week before'
      if (days % 7 === 0) return `${spell(days / 7)} weeks before`
      return `${spell(days)} days before`
    })

  if (phrases.length === 0) return ''
  if (phrases.length === 1) return phrases[0]
  return `${phrases.slice(0, -1).join(', ')}${phrases.length > 2 ? ',' : ''} and ${phrases.at(-1)}`
}
