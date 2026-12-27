import { createHash } from 'node:crypto'
import { z } from 'zod'
import { DEFAULT_BRAND, type PublicBrand } from '@/lib/brand/profile'

type ConsentBrand = Pick<PublicBrand, 'name' | 'term'>

/** Persist the exact purpose agreed to; never fold in general marketing or SMS. */
function consentText({ name, term }: ConsentBrand) {
  return `I agree that ${name} may email me about future ${term} opportunities. This is an interest list only, not registration, training, credentials, designation or a shift assignment. I can ask to be removed at any time.`
}

export const INTEREST_CONSENT = consentText(DEFAULT_BRAND)

/** A notice version, not a secret: the server always recomputes it and never accepts posted copy. */
export function interestNotice(policyRevision: string, brand: ConsentBrand = DEFAULT_BRAND) {
  const text = consentText(brand)
  return { text, revision: `${policyRevision}.${createHash('sha256').update(text).digest('base64url')}` }
}

export const interestSchema = z.object({
  firstName: z.string().trim().min(1, 'Enter your first name.').max(100, 'Use 100 characters or fewer.'),
  lastName: z.string().trim().min(1, 'Enter your last name.').max(100, 'Use 100 characters or fewer.'),
  email: z.string().trim().max(254, 'Use 254 characters or fewer.').email('Enter a valid email address.').transform((v) => v.toLowerCase()),
  consent: z.literal('on', { error: 'Please agree to be emailed about future opportunities.' }),
  website: z.string().max(0).default(''),
})
