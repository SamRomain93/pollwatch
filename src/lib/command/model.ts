import { eligibleForPlacement } from '@/lib/shifts/eligibility'

export type Slot = 'primary' | 'backup'
export type Attendance = 'pending' | 'checked_in' | 'no_show'
export type CoverageStatus = 'staffed' | 'partial' | 'uncovered'
export const SHORTAGE_HOURS = 2

export type CommandShift = {
  id: string
  locationId: string
  startsAt: string
  endsAt: string
  primaryCapacity: number
  backupCapacity: number
}

export type Coverage = {
  status: CoverageStatus
  primary: number
  backup: number
  primaryOpen: number
  backupOpen: number
  checkedIn: number
  noShows: number
  waiting: number
  shortageSoon: boolean
}

type Assignment = { slot: Slot; attendance: Attendance }

export function coverage(shift: CommandShift, assignments: readonly Assignment[], waiting: number, now: Date): Coverage {
  let primary = 0, backup = 0, checkedIn = 0, noShows = 0
  for (const assignment of assignments) {
    if (assignment.attendance === 'no_show') {
      noShows++
      continue
    }
    if (assignment.slot === 'primary') primary++
    else backup++
    if (assignment.attendance === 'checked_in') checkedIn++
  }
  return coverageFromCounts(shift, { primary, backup, checkedIn, noShows, waiting }, now)
}

export function coverageFromCounts(
  shift: Omit<CommandShift, 'id' | 'locationId'>,
  counts: Pick<Coverage, 'primary' | 'backup' | 'checkedIn' | 'noShows' | 'waiting'>,
  now: Date,
): Coverage {
  const primaryOpen = Math.max(0, shift.primaryCapacity - counts.primary)
  const backupOpen = Math.max(0, shift.backupCapacity - counts.backup)
  return {
    ...counts, primaryOpen, backupOpen,
    status: counts.primary === 0 ? 'uncovered' : primaryOpen + backupOpen > 0 ? 'partial' : 'staffed',
    shortageSoon: primaryOpen + backupOpen > 0 && Date.parse(shift.endsAt) > +now &&
      Date.parse(shift.startsAt) <= +now + SHORTAGE_HOURS * 60 * 60 * 1_000,
  }
}

export function summarize(rows: readonly Coverage[]) {
  const result = { staffed: 0, partial: 0, uncovered: 0, shortagesSoon: 0, primaryOpen: 0, backupOpen: 0, checkedIn: 0, noShows: 0, waiting: 0 }
  for (const row of rows) {
    result[row.status]++
    if (row.shortageSoon) result.shortagesSoon++
    for (const key of ['primaryOpen', 'backupOpen', 'checkedIn', 'noShows', 'waiting'] as const) result[key] += row[key]
  }
  return result
}

export type Readiness = {
  approval: 'approved' | 'pending' | 'declined' | null
  credential: 'issued' | 'pending' | 'revoked' | null
  trainedAt: string | null
}
export function ready(person: Readiness, now: Date) {
  return person.approval === 'approved' && person.credential === 'issued' &&
    person.trainedAt !== null && Date.parse(person.trainedAt) <= +now
}

export type MatchPerson = Readiness & { id: string; name: string; availability: unknown; confirmedEligibility: boolean }
export type Booking = Pick<CommandShift, 'id' | 'startsAt' | 'endsAt'> & { volunteerId: string; attendance: Attendance }
export type WaitEntry = { volunteerId: string; createdAt: string }

const dayMs = 86_400_000
const minuteMs = 60_000

function dateOrdinal(date: unknown) {
  if (typeof date !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(date)) return NaN
  const utc = Date.parse(date)
  return Number.isFinite(utc) && new Date(utc).toISOString().slice(0, 10) === date ? utc : NaN
}

function timeOffset(time: unknown, end = false) {
  if (end && time === '24:00') return dayMs
  if (typeof time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return NaN
  return (+time.slice(0, 2) * 60 + +time.slice(3)) * minuteMs
}

export function localInterval(startsAt: string, endsAt: string, zone: string) {
  const fmt = new Intl.DateTimeFormat('en', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  })
  const toWall = (at: number) => {
    const parts = Object.fromEntries(fmt.formatToParts(at).map(({ type, value }) => [type, value]))
    return Date.parse(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}Z`) + at % 1_000
  }
  const start = Date.parse(startsAt), end = Date.parse(endsAt)
  if (!(start < end)) return null
  const localStart = toWall(start), localEnd = toWall(end)
  // Fail closed when the shift crosses a clock change. The recurring local
  // format cannot specify which repeated wall-clock hour an organizer meant.
  return localEnd - localStart === end - start ? [localStart, localEnd] as const : null
}

function availableFor(availability: unknown, start: number, end: number) {
  if (!Array.isArray(availability)) return false
  const windows: { start: number; end: number }[] = []
  for (const entry of availability) {
    if (entry === null || typeof entry !== 'object') continue
    const day = dateOrdinal(entry.date)
    const from = day + timeOffset(entry.start), to = day + timeOffset(entry.end, true)
    if (to > from && to > start && from < end) windows.push({ start: from, end: to })
  }
  let covered = start
  for (const window of windows.sort((a, b) => a.start - b.start)) {
    if (window.start > covered) return false
    covered = Math.max(covered, window.end)
    if (covered >= end) return true
  }
  return false
}

export function readyAndAvailable(
  person: Readiness & { availability: unknown }, local: ReturnType<typeof localInterval>, now: Date,
) {
  return !!local && ready(person, now) && availableFor(person.availability, ...local)
}

export function matchReplacements(
  shift: CommandShift, people: readonly MatchPerson[], bookings: readonly Booking[],
  waitlist: readonly WaitEntry[], zone: string, now: Date,
) {
  if (Date.parse(shift.endsAt) <= +now) return []
  const local = localInterval(shift.startsAt, shift.endsAt, zone)
  if (!local) return []
  const start = Date.parse(shift.startsAt), end = Date.parse(shift.endsAt)
  const conflicts = new Set(bookings.filter((booking) => booking.id === shift.id ||
    (booking.attendance !== 'no_show' && Date.parse(booking.startsAt) < end && Date.parse(booking.endsAt) > start),
  ).map((booking) => booking.volunteerId))
  // SQL already ordered equal-millisecond rows with full database precision.
  const waited = new Map(waitlist.map(({ volunteerId, createdAt }, index) => [volunteerId, { time: Date.parse(createdAt), index }]))
  return people.filter((person) => !conflicts.has(person.id) && eligibleForPlacement(person.confirmedEligibility, person) &&
    readyAndAvailable(person, local, now))
    .sort((a, b) => {
      const first = waited.get(a.id), second = waited.get(b.id)
      if (first && second) return first.time - second.time || first.index - second.index
      if (first || second) return first ? -1 : 1
      return a.name.localeCompare(b.name) || a.id.localeCompare(b.id)
    })
    .map(({ id, name }) => ({ id, name, waitlisted: waited.has(id) }))
}

export const MAP_WIDTH = 560
export const MAP_HEIGHT = 340

type Coordinates = { latitude: number | null; longitude: number | null }

export function coverageMap<T extends Coordinates>(sites: readonly T[]) {
  const present: (T & { latitude: number; longitude: number })[] = []
  const missing: T[] = []
  for (const site of sites) {
    const { latitude, longitude } = site
    if (latitude !== null && longitude !== null && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180) {
      present.push({ ...site, latitude, longitude })
    } else missing.push(site)
  }
  if (present.length === 0) return { points: [], missing }

  // County-scale equirectangular projection with one scale for both axes.
  // Longitude is distances relative to the first site, unwrapped at ±180°.
  const midLat = (Math.min(...present.map((site) => site.latitude)) + Math.max(...present.map((site) => site.latitude))) / 2
  const lonScale = Math.cos(midLat * Math.PI / 180)
  const lon0 = present[0].longitude
  const xy = present.map((site) => ({ site, lon: (((site.longitude - lon0 + 540) % 360) - 180) * lonScale, lat: site.latitude }))
  const minX = Math.min(...xy.map(({ lon }) => lon)), maxX = Math.max(...xy.map(({ lon }) => lon))
  const minY = Math.min(...xy.map(({ lat }) => lat)), maxY = Math.max(...xy.map(({ lat }) => lat))
  const spanX = maxX - minX, spanY = maxY - minY
  const scale = Math.min(spanX ? (MAP_WIDTH - 64) / spanX : Infinity, spanY ? (MAP_HEIGHT - 64) / spanY : Infinity)
  const fit = Number.isFinite(scale) ? scale : 0
  return { missing, points: xy.map(({ site, lon, lat }) => ({
    site, x: MAP_WIDTH / 2 + (lon - (minX + maxX) / 2) * fit, y: MAP_HEIGHT / 2 - (lat - (minY + maxY) / 2) * fit,
  })) }
}
