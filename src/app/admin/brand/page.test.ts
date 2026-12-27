import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ authorize: vi.fn(), editor: vi.fn() }))
vi.mock('@/lib/auth/dal', () => ({ requireCapability: m.authorize }))
vi.mock('@/lib/brand', () => ({ getBrandEditor: m.editor }))
vi.mock('./mutation', () => ({ updateBrand: vi.fn() }))

import BrandPage from './page'

beforeEach(() => {
  vi.resetAllMocks()
  m.authorize.mockResolvedValue({ role: 'owner' })
  m.editor.mockResolvedValue({ values: { name: 'Reserved Demo Organizer' }, assets: { logo: null, favicon: null } })
})

it('does not load private brand settings before the owner capability check', async () => {
  m.authorize.mockRejectedValue(new Error('not the owner'))
  await expect(BrandPage()).rejects.toThrow('not the owner')
  expect(m.authorize).toHaveBeenCalledWith('content.edit')
  expect(m.editor).not.toHaveBeenCalled()
})

it('renders the owner form without an authentication-origin field', async () => {
  const html = renderToStaticMarkup(await BrandPage())
  for (const name of ['name', 'jurisdiction', 'state', 'precinctLookupUrl', 'siteDomain', 'term', 'accent', 'darkAccent', 'logo', 'favicon', 'trainingText', 'confirmationBody', 'reminderBody']) {
    expect(html).toContain(`name="${name}"`)
  }
  expect(html).toContain('Reserved Demo Organizer')
  expect(html).not.toContain('name="SITE_URL"')
})
