import { ORG } from '../config'
import type { LocationKind } from '../db/schema'

export class SetupError extends Error {}
export const siteLimit = 180_000
export const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
export function slugify(value: string) {
  return value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 80)
    .replace(/^-|-$/g, '')
}
export const template = 'name,street,city,state,zip,precincts,slug\r\n'
export function csvRow(values: string[]) {
  return values.map((v) => `"${v.replaceAll('"', '""')}"`).join(',')
}

// CSV or a tab-separated paste from a spreadsheet. Do not coerce ZIPs or precincts to numbers.
function records(data: string) {
  const text = data.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const separator = text.split('\n', 1)[0].includes('\t') ? '\t' : ','
  const rows: string[][] = []
  let row: string[] = [],
    field = '',
    quoted = false,
    closed = false
  const badQuote = () => new SetupError(`Row ${rows.length + 1}: check closing quotes.`)
  for (let i = 0; i <= text.length; i++) {
    const c = text[i] ?? '\n'
    if (quoted) {
      if (c !== '"') field += c
      else if (text[i + 1] === '"') {
        field += '"'
        i++
      } else {
        quoted = false
        closed = true
      }
    } else if (c === separator || c === '\n') {
      row.push(field.trim())
      if (row.length > 32) throw new SetupError('Too many columns. Use the location template.')
      if (c === '\n') {
        rows.push(row)
        row = []
      }
      field = ''
      closed = false
    } else if (c === '"') {
      if (field || closed) throw badQuote()
      quoted = true
    } else if (closed) {
      if (c !== ' ') throw badQuote()
    } else field += c
  }
  if (quoted) throw badQuote()
  return rows
}

const fields = new Map(
  Object.entries({
    name: 'name',
    venue: 'name',
    site: 'name',
    location: 'name',
    locationname: 'name',
    pollingplace: 'name',
    sitename: 'name',
    street: 'street',
    address: 'street',
    streetaddress: 'street',
    city: 'city',
    state: 'state',
    zip: 'zip',
    zipcode: 'zip',
    postalcode: 'zip',
    precinct: 'precincts',
    precincts: 'precincts',
    slug: 'slug',
  }),
)

export function readSites(source: string, kind: LocationKind, defaultState = ORG.state) {
  if (source.length > siteLimit)
    throw new SetupError(`Location file exceeds ${siteLimit} characters.`)
  if (!source.trim()) return []
  const [header, ...rows] = records(source)
  const keys = header.map((h) => fields.get(h.toLowerCase().replace(/[ _-]/g, '')))
  const label = kind === 'election_day' ? 'Election Day' : 'Early voting'
  if (keys.some((k) => !k))
    throw new SetupError(
      `${label}: unknown header. Use only name, street, city, state, zip, precincts, slug.`,
    )
  if (new Set(keys).size !== keys.length)
    throw new SetupError(`${label}: duplicate column headings.`)
  for (const required of ['name', 'street', 'city']) {
    if (!keys.includes(required)) throw new SetupError(`${label}: missing ${required} column.`)
  }
  const ids = new Set<string>(),
    assigned = new Set<string>()
  return rows.flatMap((r, i) => {
    if (!r.some(Boolean)) return []
    const issue = (detail: string) => new SetupError(`${label}, row ${i + 2}: ${detail}`)
    if (r.length !== keys.length)
      throw issue('column count differs from header. Quote values that contain commas.')
    if (ids.size >= 1500) throw issue('limit 1,500 locations per sheet.')
    const get = (key: string) => r[keys.indexOf(key)] || ''
    for (const key of ['name', 'street', 'city']) {
      const text = get(key)
      if (
        !text ||
        text.length > 160 ||
        /^[=+@-]|[\t\r\n\uFFFD]/.test(text) ||
        text.includes(String.fromCharCode(0))
      ) {
        throw issue(`check ${key}. Use plain text, 1 to 160 characters.`)
      }
    }
    const slug = get('slug') || slugify(get('name'))
    if (!slugPattern.test(slug) || slug.length > 80 || ids.has(slug))
      throw issue('supply a unique slug using lowercase letters, digits and hyphens.')
    ids.add(slug)
    const state = (get('state') || defaultState).toUpperCase()
    if (!/^[A-Z]{2}$/.test(state)) throw issue('use a two-letter state.')
    if (get('zip') && !/^\d{5}(-\d{4})?$/.test(get('zip')))
      throw issue('enter a five-digit ZIP or ZIP+4 as text.')
    const precincts = get('precincts')
      .toUpperCase()
      .split(/[\s,;|]+/)
      .filter(Boolean)
    if (precincts.length && kind === 'early_voting')
      throw issue('leave precincts blank for early voting.')
    for (const id of precincts) {
      if (!/^[A-Z0-9][A-Z0-9.-]{0,9}$/.test(id))
        throw issue('check precinct codes. Separate them with spaces.')
      if (assigned.has(id)) throw issue(`duplicate precinct ${id}. List each precinct once.`)
      assigned.add(id)
    }
    return [
      {
        slug,
        name: get('name'),
        street: get('street'),
        city: get('city'),
        state,
        postalCode: get('zip') || null,
        precincts,
      },
    ]
  })
}
export type Site = ReturnType<typeof readSites>[number]
