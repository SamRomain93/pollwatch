import { z } from 'zod'
import type { LocationKind, ShiftWindow } from '../db/schema'
import { easternDateTimeToUtc, easternWallClock, ELECTION_TZ } from '../time'
import { readSites, slugPattern, SetupError } from './sites'

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:mm in 24-hour time.')
const windows = z
  .array(z.strictObject({ start: time, end: time }))
  .min(1)
  .max(24)
const day = z.iso.date().refine((s) => s >= '1900-01-01', 'Use a date after 1899.')
const deadline = z
  .string()
  .regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/, 'Use YYYY-MM-DDTHH:mm.')
  .nullish()
const cycleSchema = z.strictObject({
  slug: z.string().max(80).regex(slugPattern, 'Use lowercase letters, digits and hyphens.'),
  name: z
    .string()
    .trim()
    .min(1)
    .max(160)
    .regex(/^[^=+@\-\r\n][^\r\n]*$/),
  kind: z.enum(['primary', 'general', 'municipal', 'special']),
  electionDate: day,
  electionDayShifts: windows,
  earlyVoting: z.strictObject({ start: day, end: day, shifts: windows }).nullish(),
  designationDeadlines: z.strictObject({ earlyVoting: deadline, electionDay: deadline }).optional(),
  isActive: z.boolean().default(true),
  shiftSignupsOpen: z.boolean().default(false),
  signupsClosedNote: z.string().trim().max(1200).nullish(),
})

// A clock change can make a local time impossible or give it two meanings.
export function scheduleInstant(local: string) {
  const [date, clock] = local.split('T')
  if (day.safeParse(date).success && time.safeParse(clock).success) {
    const at = easternDateTimeToUtc(date, clock)
    const wall = easternWallClock(at).getTime()
    const otherMatch = [-12, 12].some((hours) => {
      const other = new Date(at.getTime() + hours * 3600000)
      const diff = easternWallClock(other).getTime() - wall
      const alternative = new Date(other.getTime() - diff)
      return (
        alternative.getTime() !== at.getTime() && easternWallClock(alternative).getTime() === wall
      )
    })
    if (!otherMatch && new Date(wall).toISOString().slice(0, 16) === local) return at
  }
  throw new SetupError(`Invalid, skipped or ambiguous local time ${local} in ${ELECTION_TZ}.`)
}

type Slot = {
  kind: LocationKind
  shiftDate: string
  startsAt: Date
  endsAt: Date
  sortOrder: number
}

/** Pure preparation used for browser preview, server validation, and the file importer. */
export function schedule(input: unknown, dayCsv: string, earlyCsv: string, defaultState?: string) {
  const parsed = z.array(cycleSchema).min(1).max(40).safeParse(input)
  if (!parsed.success) {
    const { path, message } = parsed.error.issues[0]
    throw new SetupError(
      `Election ${Number(path[0] ?? 0) + 1} ${path.slice(1).join('.')}: ${message}`,
    )
  }
  const sites = {
    election_day: readSites(dayCsv, 'election_day', defaultState),
    early_voting: readSites(earlyCsv, 'early_voting', defaultState),
  }
  if (!sites.election_day.length) throw new SetupError('Election Day needs at least one location.')
  if (sites.early_voting.length && !parsed.data.some((e) => e.earlyVoting)) {
    throw new SetupError(
      'Early voting locations need an early voting period. Otherwise leave that sheet empty.',
    )
  }
  const slugs = new Set<string>()
  let shiftCount = 0
  const cycles = parsed.data.map((e) => {
    if (slugs.has(e.slug))
      throw new SetupError('Duplicate election slug. Give each election a unique URL.')
    slugs.add(e.slug)
    const slots: Slot[] = []
    function add(kind: LocationKind, date: string, times: ShiftWindow[]) {
      times.forEach((t, i) => {
        if (t.start >= t.end)
          throw new SetupError(`${date}: shift ${i + 1} must end after its start on the same day.`)
        if (i && t.start < times[i - 1].end)
          throw new SetupError(`${date}: list shifts in order without overlap.`)
        shiftCount += sites[kind].length
        if (shiftCount > 50000)
          throw new SetupError('More than 50,000 shifts. Split the import into separate elections.')
        slots.push({
          kind,
          shiftDate: date,
          startsAt: scheduleInstant(`${date}T${t.start}`),
          endsAt: scheduleInstant(`${date}T${t.end}`),
          sortOrder: i,
        })
      })
    }
    const early = e.earlyVoting
    if (early) {
      if (!sites.early_voting.length)
        throw new SetupError('Early voting needs at least one location.')
      if (early.start > early.end || early.end >= e.electionDate)
        throw new SetupError('Check the early voting dates. They must end before Election Day.')
      const first = Date.parse(early.start),
        last = Date.parse(early.end)
      if (last - first >= 120 * 86400000) throw new SetupError('Early voting exceeds 120 days.')
      for (let d = first; d <= last; d += 86400000)
        add('early_voting', new Date(d).toISOString().slice(0, 10), early.shifts)
    } else if (e.designationDeadlines?.earlyVoting)
      throw new SetupError('An early deadline needs an early voting period.')
    add('election_day', e.electionDate, e.electionDayShifts)
    const deadlines = e.designationDeadlines
    const values = {
      slug: e.slug,
      name: e.name,
      kind: e.kind,
      electionDate: e.electionDate,
      earlyVotingStart: early?.start ?? null,
      earlyVotingEnd: early?.end ?? null,
      earlyVotingShifts: early?.shifts ?? [],
      electionDayShifts: e.electionDayShifts,
      designationDeadlineEarlyVoting: deadlines?.earlyVoting
        ? scheduleInstant(deadlines.earlyVoting)
        : null,
      designationDeadlineElectionDay: deadlines?.electionDay
        ? scheduleInstant(deadlines.electionDay)
        : null,
      isActive: e.isActive,
      shiftSignupsOpen: e.shiftSignupsOpen,
      signupsClosedNote: e.signupsClosedNote ?? null,
    }
    return { values, slots }
  })
  return { sites, cycles, shiftCount }
}
export type Schedule = ReturnType<typeof schedule>
