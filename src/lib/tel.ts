/** Accepted public contact numbers must be usable by every dial link. */
export function validPublicPhone(value: string): boolean {
  if (!/^\+?[\d ().-]+$/.test(value)) return false
  const digits = value.replace(/\D/g, '')
  return /^1?\d{10}$/.test(digits) && (!value.startsWith('+') || digits.length === 11)
}

/**
 * A `tel:` link for a US number people read as text.
 *
 * The site shows "(202) 555-0101". A phone dials E.164. Ten digits is a US
 * number with the country code left off, so the link adds +1. Eleven digits
 * that already start with 1 keep that leading 1 — prefixing another would
 * dial a different number.
 */
export function telHref(phone: string): string {
  const digits = phone.replace(/\D/g, '')
  if (digits.length === 10) return `tel:+1${digits}`
  if (digits.length === 11 && digits.startsWith('1')) return `tel:+${digits}`
  throw new Error(
    `Expected a 10-digit US number, or 11 digits starting with 1. Got ${digits.length} digits.`,
  )
}
