import type { Election, Location, LocationKind, Shift, ShiftAssignment } from '../db/schema'
import { easternDateKey, easternWallClock, formatShiftRange } from '../time'
import { scheduleInstant } from '../setup/schedule'
import { SetupError } from '../setup/sites'

export type Capacity = Pick<Shift, 'primaryCapacity' | 'backupCapacity'>
export type Window = Capacity & { start: string; end: string }
export type SiteFields = Pick<Location, 'name' | 'street' | 'city' | 'state' | 'postalCode' | 'latitude' | 'longitude'> & { precincts: string[] }
export type ScheduleSite = SiteFields & Pick<Location, 'id' | 'slug' | 'kind'>
export type Draft =
  | ({ op: 'site'; locationId: string } & SiteFields)
  | { op: 'deadline'; electionId: string; earlyDeadline: string | null; dayDeadline: string | null }
  | { op: 'clone'; electionId: string; slug: string; name: string; electionDate: string; earlyVotingStart: string | null; earlyDeadline: string | null; dayDeadline: string | null }
  | ({ op: 'windows'; electionId: string; kind: LocationKind; locationId: string | null; from: string; through: string; skipWeekends: boolean; holidays: string[] } & (
    | { mode: 'replace'; windows: Window[] }
    | ({ mode: 'resize' } & Capacity)
    | { mode: 'close' }
    | { mode: 'relocate'; newLocationId: string }
  ))

type ExistingShift = Shift & { electionName: string }
type NewShift = Omit<Shift, 'id' | 'electionId'>
type TargetShift = NewShift & { electionId: string }
type Update = { id: string; next: Pick<Shift, 'locationId' | 'startsAt' | 'endsAt' | 'sortOrder'> & Capacity }
type Assignment = Pick<ShiftAssignment, 'id' | 'shiftId' | 'slot' | 'attendance'> & { personId: string }
type QueueEntry = { id: string; shiftId: string; personId: string }
export type Snapshot = {
  election: Election | null
  slugTaken: boolean
  sites: ScheduleSite[]
  shifts: ExistingShift[]
  assignments: Assignment[]
  queue: QueueEntry[]
}

export type Notice = {
  personId: string
  kind: 'changed' | 'closed'
  status: 'assignment' | 'waitlist'
  before: string
  after: string | null
}
export type Review = {
  title: string
  added: number
  updated: number
  closed: number
  released: number
  removedFromWaitlist: number
  recipients: number
  totalDetails: number
  details: string[]
}
type Plan = {
  adds: Array<NewShift | TargetShift>
  updates: Update[]
  deletes: ExistingShift[]
  electionCreate?: Omit<Election, 'id' | 'createdAt'>
  electionUpdate?: Partial<Pick<Election, 'designationDeadlineEarlyVoting' | 'designationDeadlineElectionDay' | 'earlyVotingShifts' | 'electionDayShifts'>>
  siteUpdate?: { id: string; next: SiteFields }
  notices: Notice[]
  review: Review
}

const DAY = 86_400_000
const MAX_SHIFTS = 50_000
const dateOffset = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / DAY
const plusDays = (date: string, n: number) => new Date(Date.parse(date) + n * DAY).toISOString().split('T')[0]
const local = (at: Date) => easternWallClock(at).toISOString().slice(0, 16)
const clock = (at: Date) => local(at).slice(11)
const address = (s: SiteFields) => `${s.name}, ${s.street}, ${s.city}, ${s.state}${s.postalCode ? ` ${s.postalCode}` : ''}`
const place = (s: SiteFields) => `${address(s)}${s.latitude === null ? '' : ` (map: ${s.latitude}, ${s.longitude})`}`
const description = (s: NewShift) => `${s.shiftDate}, ${formatShiftRange(s.startsAt, s.endsAt)} (${s.primaryCapacity} primary, ${s.backupCapacity} backup)`
const atSameTime = (a: NewShift, b: NewShift) => +a.startsAt === +b.startsAt && +a.endsAt === +b.endsAt
const notEqual = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b)
const byTime = (a: NewShift, b: NewShift) => +a.startsAt - +b.startsAt
function byShift<T extends { shiftId: string }>(rows: T[]) {
  const map = new Map<string, T[]>()
  for (const row of rows) {
    if (!map.has(row.shiftId)) map.set(row.shiftId, [])
    map.get(row.shiftId)!.push(row)
  }
  return map
}
function groupWindows(rows: ExistingShift[]) {
  const groups = new Map<string, ExistingShift[]>()
  for (const row of rows) {
    const key = `${row.locationId}/${row.shiftDate}`
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(row)
  }
  return groups
}

export function planSchedule(snapshot: Snapshot, draft: Draft, { now }: { now: Date }): Plan {
  const { election } = snapshot
  const today = easternDateKey(now)
  const sites = new Map(snapshot.sites.map((site) => [site.id, site]))
  const siteFor = (id: string) => {
    const site = sites.get(id)
    if (!site) throw new SetupError('That location no longer exists.')
    return site
  }
  const assignments = byShift(snapshot.assignments), queue = byShift(snapshot.queue)
  const plan: Plan = {
    adds: [], updates: [], deletes: [], notices: [],
    review: { title: '', added: 0, updated: 0, closed: 0, released: 0, removedFromWaitlist: 0, recipients: 0, totalDetails: 0, details: [] },
  }
  function detail(text: string) {
    if (plan.review.totalDetails++ < 100) plan.review.details.push(text)
  }
  function notify(old: ExistingShift, site: SiteFields, next: NewShift | null, nextSite = site) {
    const describe = (shift: NewShift, location: SiteFields) =>
      `${old.electionName}: ${shift.shiftDate}, ${formatShiftRange(shift.startsAt, shift.endsAt)} at ${place(location)}`
    const common = {
      kind: next ? 'changed' as const : 'closed' as const,
      before: describe(old, site), after: next ? describe(next, nextSite) : null,
    }
    for (const r of assignments.get(old.id) ?? []) {
      if (r.attendance !== 'no_show') plan.notices.push({ personId: r.personId, status: 'assignment', ...common })
    }
    for (const r of queue.get(old.id) ?? []) plan.notices.push({ personId: r.personId, status: 'waitlist', ...common })
  }
  function change(old: ExistingShift, next: NewShift | null) {
    if (next && old.locationId === next.locationId && atSameTime(old, next) && old.primaryCapacity === next.primaryCapacity && old.backupCapacity === next.backupCapacity && old.sortOrder === next.sortOrder) return
    const site = siteFor(old.locationId)
    const newSite = next ? siteFor(next.locationId) : site
    const move = !next || !atSameTime(old, next) || old.locationId !== next.locationId
    if (old.startsAt <= now || (next && next.startsAt <= now))
      throw new SetupError(`${site.name}, ${old.shiftDate}: a started or past shift cannot be changed.`)
    const holders = assignments.get(old.id) ?? []
    if (move && holders.some((a) => a.attendance !== 'pending'))
      throw new SetupError(`${site.name}, ${old.shiftDate}: recorded attendance prevents changing or closing this shift.`)
    if (next) {
      const live = holders.filter((a) => a.attendance !== 'no_show')
      if (live.filter((a) => a.slot === 'primary').length > next.primaryCapacity || live.filter((a) => a.slot === 'backup').length > next.backupCapacity)
        throw new SetupError(`${site.name}, ${old.shiftDate}: capacity cannot be lower than occupied seats. Reassign or release those seats first.`)
      const { locationId, startsAt, endsAt, primaryCapacity, backupCapacity, sortOrder } = next
      plan.updates.push({ id: old.id, next: { locationId, startsAt, endsAt, primaryCapacity, backupCapacity, sortOrder } })
      detail(old.locationId === locationId
        ? `${site.name}: ${description(old)} → ${description(next)}`
        : `${description(old)}: move from ${place(site)} to ${place(newSite)}`)
    } else {
      plan.deletes.push(old)
      plan.review.released += holders.length
      plan.review.removedFromWaitlist += queue.get(old.id)?.length ?? 0
      detail(`${site.name}: close ${description(old)} (${holders.length} assignments, ${queue.get(old.id)?.length ?? 0} on waitlist)`)
    }
    if (move) notify(old, site, next, newSite)
  }
  const deadline = (value: string | null) => value ? scheduleInstant(value) : null

  if (draft.op === 'site') {
    const site = siteFor(draft.locationId)
    const { name, street, city, state, postalCode, latitude, longitude, precincts } = draft
    if (site.kind === 'early_voting' && precincts.length) throw new SetupError('Leave precincts blank for early voting locations.')
    const next = { name, street, city, state, postalCode, latitude, longitude, precincts: [...precincts].sort() }
    const codes = [...site.precincts].sort()
    const directoryChanged = notEqual(
      [site.name, site.street, site.city, site.state, site.postalCode, site.latitude, site.longitude],
      [name, street, city, state, postalCode, latitude, longitude],
    )
    if (!directoryChanged && !notEqual(codes, next.precincts)) throw new SetupError('No location changes to review.')
    plan.siteUpdate = { id: site.id, next }
    plan.review.title = `Edit shared location: ${site.name}`
    if (directoryChanged) {
      detail(`${place(site)} → ${place(next)}`)
      for (const shift of snapshot.shifts) if (shift.locationId === site.id && shift.startsAt > now) notify(shift, site, shift, next)
    }
    if (notEqual(codes, next.precincts)) detail(`Precincts: ${codes.join(', ') || 'none'} → ${next.precincts.join(', ') || 'none'}`)
    detail('The directory edit applies to this shared location in every election.')
  } else {
    if (!election || election.id !== draft.electionId) throw new SetupError('Choose an existing election.')
    plan.review.title = election.name
    if (draft.op === 'deadline') {
      if (election.electionDate < today) throw new SetupError('Past elections are read-only.')
      if (draft.earlyDeadline && !election.earlyVotingStart) throw new SetupError('This election has no early voting period.')
      const early = deadline(draft.earlyDeadline), day = deadline(draft.dayDeadline)
      const oldEarly = election.designationDeadlineEarlyVoting, oldDay = election.designationDeadlineElectionDay
      if (!notEqual([oldEarly, oldDay], [early, day])) throw new SetupError('No deadline changes to review.')
      plan.electionUpdate = { designationDeadlineEarlyVoting: early, designationDeadlineElectionDay: day }
      const show = (value: Date | null) => value ? local(value).replace('T', ' ') : 'none'
      detail(`Early voting designation: ${show(oldEarly)} → ${show(early)}`)
      detail(`Election Day designation: ${show(oldDay)} → ${show(day)}`)
    } else if (draft.op === 'clone') {
      if (snapshot.slugTaken) throw new SetupError('That election URL is already in use.')
      if (draft.electionDate <= today || draft.electionDate === election.electionDate)
        throw new SetupError('Choose a different, future Election Day.')
      const oldStart = election.earlyVotingStart, oldEnd = election.earlyVotingEnd
      const dayShift = dateOffset(election.electionDate, draft.electionDate)
      const earlyStart = oldStart ? draft.earlyVotingStart || plusDays(oldStart, dayShift) : null
      const earlyShift = oldStart && earlyStart ? dateOffset(oldStart, earlyStart) : 0
      const earlyEnd = oldEnd ? plusDays(oldEnd, earlyShift) : null
      if (!oldStart && (draft.earlyVotingStart || draft.earlyDeadline)) throw new SetupError('The source election has no early voting period.')
      if (earlyStart && (!earlyEnd || earlyStart <= today || earlyEnd >= draft.electionDate))
        throw new SetupError('Cloned early voting must start in the future and end before Election Day.')
      const { name, slug, electionDate } = draft
      plan.electionCreate = {
        name, slug, electionDate, kind: election.kind, earlyVotingStart: earlyStart, earlyVotingEnd: earlyEnd,
        earlyVotingShifts: election.earlyVotingShifts, electionDayShifts: election.electionDayShifts,
        designationDeadlineEarlyVoting: deadline(draft.earlyDeadline), designationDeadlineElectionDay: deadline(draft.dayDeadline),
        isActive: true, shiftSignupsOpen: false, signupsClosedNote: null,
      }
      plan.review.title = `Duplicate ${election.name} as ${name}`
      detail(`New Election Day: ${electionDate} · URL: /polling-locations/${slug}`)
      if (earlyStart) detail(`New early voting period: ${earlyStart} through ${earlyEnd}`)
      detail(`New designation deadlines: early voting ${draft.earlyDeadline || 'none'}; Election Day ${draft.dayDeadline || 'none'}.`)
      detail('Enrollment stays closed. No volunteers, assignments, attendance, credentials, cancellations or waitlist entries are copied.')
      for (const s of snapshot.shifts) {
        const site = siteFor(s.locationId)
        const offset = site.kind === 'early_voting' ? earlyShift : dayShift
        const shiftDate = plusDays(s.shiftDate, offset)
        const startsAt = scheduleInstant(`${shiftDate}T${clock(s.startsAt)}`)
        const endsAt = scheduleInstant(`${plusDays(local(s.endsAt).slice(0, 10), offset)}T${clock(s.endsAt)}`)
        const { locationId, primaryCapacity, backupCapacity, sortOrder } = s
        const next = { shiftDate, locationId, startsAt, endsAt, primaryCapacity, backupCapacity, sortOrder }
        plan.adds.push(next)
        detail(`${site.name}: add ${description(next)}`)
      }
      if (!plan.adds.length) throw new SetupError('There are no shifts to copy.')
    } else {
      const { kind, from, through, locationId, holidays, mode, skipWeekends } = draft
      const early = kind === 'early_voting'
      const first = early ? election.earlyVotingStart : election.electionDate
      const last = early ? election.earlyVotingEnd : election.electionDate
      if (!first || !last || from < first || through > last || from > through || dateOffset(from, through) >= 120)
        throw new SetupError('Choose up to 120 dates inside the selected voting period.')
      if (from < today) throw new SetupError('Past dates cannot be changed.')
      if (draft.mode === 'relocate') {
        const destination = siteFor(draft.newLocationId)
        if (!locationId || locationId === destination.id || destination.kind !== kind || siteFor(locationId).kind !== kind)
          throw new SetupError('Choose two different sites in the same voting period.')
        const existing = snapshot.shifts.filter((s) => s.locationId === destination.id)
        for (const old of snapshot.shifts.filter((s) => s.locationId === locationId && s.shiftDate >= from && s.shiftDate <= through)) {
          if (existing.some((s) => s.startsAt < old.endsAt && old.startsAt < s.endsAt))
            throw new SetupError(`${destination.name}, ${old.shiftDate}: overlapping destination shifts. Resolve the overlap before moving shifts.`)
          change(old, { ...old, locationId: destination.id })
        }
        if (!plan.updates.length) throw new SetupError('No shifts to move within the selected dates.')
        plan.review.updated = plan.updates.length
        plan.review.recipients = new Set(plan.notices.map((n) => n.personId)).size
        return plan
      }
      if (holidays.some((d) => d < from || d > through)) throw new SetupError('Holiday exclusions must fall within the selected dates.')
      const holidayDates = new Set(holidays)
      const used = new Set(snapshot.shifts.map((s) => s.locationId))
      const targets = locationId ? [siteFor(locationId)] : snapshot.sites.filter((s) => s.kind === kind && used.has(s.id))
      if (!targets.length || targets.some((s) => s.kind !== kind)) throw new SetupError('Choose a location from this voting period.')
      const selected = new Set(targets.map((s) => s.id))
      const shiftGroups = groupWindows(snapshot.shifts.filter((s) => selected.has(s.locationId) && s.shiftDate >= from && s.shiftDate <= through))
      const adjust = mode === 'replace' ? draft.windows : []
      if (adjust.some((w, i) => w.start >= w.end || (i > 0 && adjust[i - 1].end > w.start)))
        throw new SetupError('List windows in time order with no overlaps; end must follow start.')
      if (targets.length * (dateOffset(from, through) + 1) * Math.max(1, adjust.length) > MAX_SHIFTS)
        throw new SetupError('Too many shifts in one revision. Review a smaller range or one site at a time.')
      for (let date = from; date <= through; date = plusDays(date, 1)) {
        const excluded = mode === 'close' || holidayDates.has(date) || (skipWeekends && [0, 6].includes(new Date(date).getUTCDay()))
        const templates = excluded ? [] : adjust.map(({ start, end, ...seats }, sortOrder) => ({
          shiftDate: date, startsAt: scheduleInstant(`${date}T${start}`), endsAt: scheduleInstant(`${date}T${end}`), sortOrder, ...seats,
        }))
        for (const site of targets) {
          const existing = (shiftGroups.get(`${site.id}/${date}`) ?? []).sort(byTime)
          if (excluded) { for (const old of existing) change(old, null); continue }
          if (draft.mode === 'resize') {
            for (const old of existing) change(old, { ...old, primaryCapacity: draft.primaryCapacity, backupCapacity: draft.backupCapacity })
            continue
          }
          const desired = templates.map((w) => ({ ...w, locationId: site.id, electionId: election.id }))
          // Keep identical starts first. An equal number of remaining old/new
          // windows indicates a retime; unequal counts are explicit closures/adds.
          const byStart = new Map(desired.map((w) => [+w.startsAt, w]))
          const unmatched = []
          for (const old of existing) {
            const exact = byStart.get(+old.startsAt)
            if (exact) { change(old, exact); byStart.delete(+old.startsAt) }
            else unmatched.push(old)
          }
          const remaining = [...byStart.values()]
          if (unmatched.length === remaining.length) unmatched.forEach((old, i) => change(old, remaining[i]))
          else {
            for (const old of unmatched) change(old, null)
            for (const next of remaining) {
              if (next.startsAt <= now) throw new SetupError(`${site.name}, ${date}: cannot add a past shift.`)
              plan.adds.push(next)
              detail(`${site.name}: add ${description(next)}`)
            }
          }
        }
      }
      if (mode === 'replace' && !locationId && from === first && through === last) {
        const base = adjust.map(({ start, end }) => ({ start, end }))
        const property = early ? 'earlyVotingShifts' : 'electionDayShifts'
        if (notEqual(election[property], base)) plan.electionUpdate = { [property]: base }
      }
      if (!plan.adds.length && !plan.updates.length && !plan.deletes.length && !plan.electionUpdate)
        throw new SetupError('No shifts change with these selections.')
    }
  }
  plan.review.added = plan.adds.length
  plan.review.updated = plan.updates.length
  plan.review.closed = plan.deletes.length
  plan.review.recipients = new Set(plan.notices.map((n) => n.personId)).size
  return plan
}
export type SchedulePlan = ReturnType<typeof planSchedule>
