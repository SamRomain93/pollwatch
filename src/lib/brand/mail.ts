import type { EmailMessage } from '@/lib/notify/email'

import { brandRecipe } from './mail-recipe'
import type { BrandProfile } from './profile'

export async function getMailBrand(): Promise<Readonly<BrandProfile> | null> {
  try {
    // Bare-Node CLI consumers cannot import Next's server-only DB module.
    const { getBrandProfile } = await import('./index')
    return await getBrandProfile()
  } catch {
    return null
  }
}

/** Call once before provider dispatch. Untyped mail is left entirely alone. */
export async function brandMessage(message: EmailMessage, snapshot?: Readonly<BrandProfile> | null): Promise<EmailMessage> {
  const render = brandRecipe(message)
  if (!render) return message
  try {
    const brand = snapshot === undefined ? await getMailBrand() : snapshot
    if (!brand) return message
    const { subject, html, text } = render(brand)
    return { ...message, subject, html, text }
  } catch {
    return message
  }
}
