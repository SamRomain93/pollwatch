import type { EmailMessage } from '@/lib/notify/email'

import { DEFAULT_BRAND, type BrandProfile } from './profile'

const renderWithBrand = Symbol('renderWithBrand')

type Render = (brand: Readonly<BrandProfile>) => EmailMessage
type TemplateMessage = EmailMessage & { [renderWithBrand]?: Render }

/** Preserve a synchronous, database-free default for CLI consumers. */
export function runtimeTemplate<T>(
  render: (params: T, brand: Readonly<BrandProfile>) => EmailMessage,
) {
  return (params: T): TemplateMessage => ({
    ...render(params, DEFAULT_BRAND),
    [renderWithBrand]: (brand) => render(params, brand),
  })
}

export function brandRecipe(message: TemplateMessage): Render | undefined {
  return message[renderWithBrand]
}
