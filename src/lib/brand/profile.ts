import { validPublicPhone } from '@/lib/tel'
import { ORG } from '@/lib/config'

export const BRAND_FIELDS = [
  'name', 'jurisdiction', 'state', 'email', 'phone', 'precinctLookupUrl', 'siteDomain',
  'term', 'termPlural', 'accent', 'darkAccent', 'trainingText', 'trainingUrl',
  'confirmationSubject', 'confirmationBody', 'reminderSubject', 'reminderBody',
] as const

export type BrandField = (typeof BRAND_FIELDS)[number]
export type BrandProfile = Record<BrandField, string>
export type BrandOverrides = Partial<BrandProfile>
export type PublicBrand = Omit<BrandProfile, 'confirmationSubject' | 'confirmationBody' | 'reminderSubject' | 'reminderBody'>

export const DEFAULT_BRAND: Readonly<BrandProfile> = Object.freeze({
  name: ORG.name,
  jurisdiction: ORG.jurisdiction,
  state: ORG.state,
  email: ORG.email,
  phone: ORG.phone,
  precinctLookupUrl: ORG.precinctLookupUrl,
  siteDomain: '',
  term: 'poll watcher',
  termPlural: 'poll watchers',
  accent: '#9f1239',
  darkAccent: '#fb7185',
  trainingText: '',
  trainingUrl: '',
  confirmationSubject: '',
  confirmationBody: '',
  reminderSubject: '',
  reminderBody: '',
})

export const BRAND_LIMITS: Readonly<Record<BrandField, number>> = Object.freeze({
  name: 120, jurisdiction: 120, state: 2, email: 254, phone: 25,
  precinctLookupUrl: 400, siteDomain: 253, term: 40, termPlural: 40,
  accent: 7, darkAccent: 7, trainingText: 2500, trainingUrl: 400,
  confirmationSubject: 120, confirmationBody: 2500, reminderSubject: 120, reminderBody: 2500,
})

export const SUBJECT_TOKENS = ['organization', 'term', 'termPlural'] as const
export const BODY_TOKENS = [...SUBJECT_TOKENS, 'firstName'] as const

const multilineFields = new Set<BrandField>(['trainingText', 'confirmationBody', 'reminderBody'])

function httpsLink(value: string) {
  if (!/^https:\/\//i.test(value) || /[\s\\<>"`]/.test(value)) return false
  const url = URL.parse(value)
  return !!url && !!url.hostname && !url.username && !url.password
}

function displayDomain(value: string) {
  // This is a display label, not an origin, redirect, or mailbox.
  const parts = value.split('.')
  return parts.length >= 2 && /^[a-z][a-z0-9-]*$/i.test(parts.at(-1)!) &&
    parts.every((part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part))
}

function luminance(hex: string) {
  const linear = [1, 3, 5].map((index) => {
    const srgb = Number.parseInt(hex.slice(index, index + 2), 16) / 255
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
}

function hasContrast(text: string, surfaces: readonly string[]) {
  const a = luminance(text)
  return surfaces.every((surface) => {
    const b = luminance(surface)
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) >= 4.5
  })
}

function hasControls(field: BrandField, value: string) {
  const controls = multilineFields.has(field)
    ? /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/u
    : /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u
  return controls.test(value)
}

export function brandFieldError(field: BrandField, value: string): string | undefined {
  if (value.length > BRAND_LIMITS[field]) return `Use no more than ${BRAND_LIMITS[field]} characters.`
  if (hasControls(field, value)) return 'Remove unsupported control characters.'
  if (value === '') return

  switch (field) {
    case 'name':
      if (/[<>"\\,;:]/.test(value)) return 'Use a name without angle brackets, quotes, backslashes, commas, semicolons, or colons.'
      break
    case 'state':
      if (!/^[a-z]{2}$/i.test(value)) return 'Enter a two-letter state or region code.'
      break
    case 'email':
      if (!/^[a-z0-9_.+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/i.test(value)) return 'Enter one email address.'
      break
    case 'phone':
      if (!validPublicPhone(value)) return 'Include a ten-digit number with area code, optionally prefixed by +1.'
      break
    case 'precinctLookupUrl':
      if (value !== '/contact' && !httpsLink(value)) return 'Use an HTTPS address or /contact.'
      break
    case 'trainingUrl':
      if (!httpsLink(value)) return 'Use an HTTPS address without embedded credentials.'
      break
    case 'siteDomain':
      if (!displayDomain(value)) return 'Enter a domain only, without a scheme, path, or port (e.g. polls.example.test).'
      break
    case 'accent':
    case 'darkAccent': {
      if (!/^#[a-f0-9]{6}$/i.test(value)) return 'Enter a six-digit hex color such as #083344.'
      const surfaces = field === 'accent'
        ? ['#ffffff', '#fafaf9', '#fff1f2']
        : ['#0c0a09', '#171412', '#1c1917', '#2a1418']
      // These include the neutral surface colors and the text on filled buttons.
      if (!hasContrast(value, surfaces)) return field === 'accent'
        ? 'Choose a darker color with at least 4.5:1 contrast against light surfaces.'
        : 'Choose a lighter color with at least 4.5:1 contrast against dark surfaces.'
      break
    }
    case 'confirmationSubject':
    case 'reminderSubject':
    case 'confirmationBody':
    case 'reminderBody': {
      const allowed: readonly string[] = field.endsWith('Subject') ? SUBJECT_TOKENS : BODY_TOKENS
      if ([...value.matchAll(/\{\{([^{}]*)\}\}/g)].some((match) => !allowed.includes(match[1]))) {
        return `Use only these placeholders: ${allowed.map((token) => `{{${token}}}`).join(', ')}.`
      }
      break
    }
  }
}

export type BrandValidation = { ok: true; values: BrandOverrides } | { ok: false; field: BrandField; message: string }

export function parseBrandFields(raw: Record<string, unknown>): BrandValidation {
  const values: BrandOverrides = {}
  for (const field of BRAND_FIELDS) {
    const input = raw[field] ?? ''
    if (typeof input !== 'string') return { ok: false, field, message: 'Enter text for this field.' }
    const normalized = multilineFields.has(field) ? input.replace(/\r\n/g, '\n') : input
    // Reject control characters even when trimming would hide them.
    const value = normalized.trim()
    const bad = hasControls(field, normalized) ? 'Remove unsupported control characters.' : brandFieldError(field, value)
    if (bad) return { ok: false, field, message: bad }
    if (!value) continue
    values[field] = field === 'state'
      ? value.toUpperCase()
      : field === 'siteDomain' || field === 'accent' || field === 'darkAccent' ? value.toLowerCase() : value
  }
  return { ok: true, values }
}

export function resolveBrand(values: BrandOverrides): BrandProfile {
  return { ...DEFAULT_BRAND, ...values }
}
