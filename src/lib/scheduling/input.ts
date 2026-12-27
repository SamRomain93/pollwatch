import { z } from 'zod'
import { slugPattern } from '../setup/sites'

const id = z.uuid('Choose an existing election or location.')
const date = z.iso.date('Use YYYY-MM-DD dates.').refine((d) => d >= '1900-01-01', 'Choose a date after 1899.')
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use 24-hour HH:mm times.')
const deadline = z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/, 'Use a date and time for the designation deadline.').nullable()
const label = z.string().trim().min(1, 'Enter a name or address.').max(160)
  .refine((value) => !/^[=+@-]/.test(value) && [...value].every((c) => c.charCodeAt(0) >= 32 && c.charCodeAt(0) !== 127), 'Use plain text for names and addresses.')
const seats = {
  primaryCapacity: z.number().int().min(1, 'Primary seats must be 1–100.').max(100),
  backupCapacity: z.number().int().min(0).max(100, 'Backup seats must be 0–100.'),
}
const deadlines = { earlyDeadline: deadline, dayDeadline: deadline }
const range = {
  op: z.literal('windows'), electionId: id, locationId: id.nullable(), kind: z.enum(['early_voting', 'election_day']),
  from: date, through: date, skipWeekends: z.boolean(), holidays: z.array(date).max(120),
}
export const scheduleDraft = z.discriminatedUnion('op', [
  z.discriminatedUnion('mode', [
    z.strictObject({ ...range, mode: z.literal('replace'), windows: z.array(z.strictObject({ start: clock, end: clock, ...seats })).min(1, 'Enter at least one window.').max(24) }),
    z.strictObject({ ...range, mode: z.literal('resize'), ...seats }),
    z.strictObject({ ...range, mode: z.literal('close') }),
    z.strictObject({ ...range, mode: z.literal('relocate'), locationId: id, newLocationId: id }),
  ]),
  z.strictObject({ op: z.literal('deadline'), electionId: id, ...deadlines }),
  z.strictObject({ op: z.literal('clone'), electionId: id, name: label, slug: z.string().max(80).regex(slugPattern, 'Use lowercase letters, digits and hyphens for the slug.'), electionDate: date, earlyVotingStart: date.nullable(), ...deadlines }),
  z.strictObject({
    op: z.literal('site'), locationId: id, name: label, street: label, city: label,
    state: z.string().regex(/^[A-Z]{2}$/, 'Use a two-letter state.'),
    postalCode: z.string().regex(/^\d{5}(-\d{4})?$/, 'Use a five-digit ZIP code or ZIP+4.').nullable(),
    precincts: z.array(z.string().regex(/^[A-Z0-9][A-Z0-9.-]{0,9}$/, 'Check precinct codes.')).max(200)
      .refine((values) => new Set(values).size === values.length, 'List each precinct once.'),
    latitude: z.number().min(-90).max(90).nullable(), longitude: z.number().min(-180).max(180).nullable(),
  }).refine((v) => (v.latitude === null) === (v.longitude === null), 'Enter both coordinates or leave both blank.'),
])
export const applyInput = z.strictObject({ receipt: id, draft: scheduleDraft })
const text = (value: FormDataEntryValue | null) => typeof value === 'string' ? value.trim() : ''
const list = (value: string) => value.split(/[\s,;|]+/).filter(Boolean)
const unsigned = (value?: string) => value && /^\d{1,3}$/.test(value) ? Number(value) : NaN
const coordinate = (value: string) => value ? /^-?(?:\d+(?:\.\d+)?|\.\d+)$/.test(value) ? Number(value) : NaN : null

export function readScheduleForm(form: FormData): unknown {
  const get = (name: string) => text(form.get(name))
  const electionId = get('electionId'), op = get('op')
  if (op === 'site') return {
    op, locationId: get('locationId'), name: get('name'), street: get('street'), city: get('city'),
    state: get('state').toUpperCase(), postalCode: get('postalCode') || null, precincts: list(get('precincts').toUpperCase()),
    latitude: coordinate(get('latitude')), longitude: coordinate(get('longitude')),
  }
  const deadlines = { earlyDeadline: get('earlyDeadline') || null, dayDeadline: get('dayDeadline') || null }
  if (op === 'deadline') return { op, electionId, ...deadlines }
  if (op === 'clone') return { op, electionId, name: get('name'), slug: get('slug'), electionDate: get('electionDate'), earlyVotingStart: get('earlyVotingStart') || null, ...deadlines }
  if (op !== 'windows') return { op }
  const mode = get('mode')
  const common = {
    op, electionId, mode, locationId: get('locationId') || null, kind: get('kind'),
    from: get('from'), through: get('through') || get('from'), skipWeekends: get('skipWeekends') === 'on', holidays: list(get('holidays')),
  }
  if (mode === 'resize') return { ...common, primaryCapacity: unsigned(get('primaryCapacity')), backupCapacity: unsigned(get('backupCapacity')) }
  if (mode === 'close') return common
  if (mode === 'relocate') return { ...common, newLocationId: get('newLocationId') }
  const ends = form.getAll('windowEnd').map(text), primary = form.getAll('windowPrimary').map(text), backup = form.getAll('windowBackup').map(text)
  return {
    ...common, windows: form.getAll('windowStart').map(text).map((start, i) => ({
      start, end: ends[i], primaryCapacity: unsigned(primary[i]), backupCapacity: unsigned(backup[i]),
    })),
  }
}

export function readApplyForm(form: FormData): unknown {
  const raw = text(form.get('draft'))
  let draft: unknown
  if (raw.length <= 16_000) {
    try { draft = JSON.parse(raw) } catch { /* invalid request */ }
  }
  return { receipt: text(form.get('receipt')), draft }
}
