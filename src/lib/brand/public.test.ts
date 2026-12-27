import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'

import ContactPage from '@/app/contact/page'
import Guide from '@/app/guide/page'
import Instructions from '@/app/instructions/page'
import RootLayout, { generateMetadata } from '@/app/layout'
import HomePage from '@/app/page'
import ResetRequestPage from '@/app/sign-in/reset/page'
import SetupPage from '@/app/admin/setup/page'
import { checkRateLimit } from '@/lib/auth/rate-limit'
import { DEFAULT_BRAND } from './profile'

const identity = {
  ...DEFAULT_BRAND, name: 'Riverside & Neighbors', jurisdiction: 'Riverside Borough', state: 'OR',
  email: 'help@neighbor.example.test', phone: '(202) 555-0111', term: 'election observer',
  termPlural: 'election observers', siteDomain: 'polls.example.test', accent: '#083344', darkAccent: '#67e8f9',
  trainingText: '<script>Training note</script>', trainingUrl: 'https://training.example.test/start',
}
const image = 'data:image/png;base64,AA=='
const mocks = vi.hoisted(() => ({ getBrand: vi.fn(), attempts: vi.fn() }))
vi.mock('./index', () => ({ getBrand: mocks.getBrand, getBrandOverrides: async () => ({ email: identity.email }), getBrandAssets: async () => ({ logo: image, favicon: image }) }))
vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'x-real-ip': '127.0.0.1' }) }))
vi.mock('@/lib/db', () => ({ db: { select: () => ({ from: () => ({ where: mocks.attempts }) }) } }))
vi.mock('@/lib/auth/session', () => ({ getSessionUser: async () => null }))
vi.mock('@/lib/auth/dal', () => ({ requireUser: async () => ({}), requireCapability: async () => ({}) }))
vi.mock('@/lib/installation/runtime', () => ({ getInstallationState: async () => 'installed' }))
vi.mock('@/lib/policy', () => ({ getPolicy: async () => null }))
vi.mock('next/navigation', () => ({ usePathname: () => '/' }))
vi.mock('@/lib/queries/elections', () => ({ listElections: async () => [] }))
vi.mock('@/lib/queries/locations', () => ({ listLocations: async () => [] }))
vi.mock('@/lib/content', () => ({ getContent: async () => 'Instructions', getContentMap: async () => ({}) }))
vi.mock('@/app/sign-in/reset/actions', () => ({ requestReset: vi.fn(), completeReset: vi.fn() }))
vi.mock('@/app/admin/actions', () => ({ changeSignups: vi.fn(), importSchedule: vi.fn() }))
mocks.getBrand.mockResolvedValue(identity)

it('applies owner identity, local image metadata, validated palette and non-linked site domain in the layout', async () => {
  const metadata = await generateMetadata()
  expect(metadata.title).toMatchObject({ default: 'Riverside & Neighbors' })
  expect(metadata.icons).toMatchObject({ icon: [{ url: image, type: 'image/png' }] })
  const html = renderToStaticMarkup(await RootLayout({ params: Promise.resolve({}), children: createElement('p', null, 'Dashboard') }))
  for (const value of ['Riverside &amp; Neighbors', 'Riverside Borough', 'polls.example.test', image, '--brand-accent-light:#083344', '--brand-accent-dark:#67e8f9']) expect(html).toContain(value)
  expect(html).not.toContain('href="https://polls.example.test')
})

it('uses owner identity and terminology on the home and contact pages', async () => {
  const home = renderToStaticMarkup(await HomePage())
  expect(home).toContain('election observer')
  expect(home).toContain('Riverside &amp; Neighbors')
  const contact = renderToStaticMarkup(await ContactPage())
  expect(contact).toContain('mailto:help@neighbor.example.test')
  expect(contact).toContain('Riverside Borough, OR')
})

it('uses current owner support contacts for password recovery without advertising closed intake', async () => {
  const html = renderToStaticMarkup(await ResetRequestPage())
  expect(html).toContain('href="mailto:help@neighbor.example.test"')
  expect(html).toContain('href="tel:+12025550111"')
  expect(html).not.toMatch(/href="\/(register|interest)"/)
})

it('shows the current organization and role on election setup', async () => {
  const html = renderToStaticMarkup(await SetupPage())
  expect(html).toContain('Riverside &amp; Neighbors')
  expect(html).toContain('Riverside Borough, OR')
  expect(html).toContain('election observer')
  expect(html).toContain('Blank states use OR.')
})

it('uses branded support in sign-in limits and preserves the denial if brand loading rejects', async () => {
  mocks.attempts.mockResolvedValue([{ identityFailures: 8, ipFailures: 8 }])
  expect(await checkRateLimit('sign_in', 'example')).toMatchObject({ allowed: false, message: expect.stringContaining(identity.email) })
  mocks.getBrand.mockRejectedValueOnce(new Error('unavailable'))
  expect(await checkRateLimit('sign_in', 'example')).toMatchObject({ allowed: false, message: expect.stringContaining(DEFAULT_BRAND.email) })
})

it('publishes owner training in instructions and guide as escaped text with a safe link', async () => {
  for (const page of [Instructions, Guide]) {
    const html = renderToStaticMarkup(await page())
    expect(html).toContain('&lt;script&gt;Training note&lt;/script&gt;')
    expect(html).toContain('href="https://training.example.test/start"')
    expect(html).toContain('help@neighbor.example.test')
    if (page === Instructions) expect(html).toContain('href="tel:+12025550111"')
    expect(html).not.toContain('<script>Training note')
  }
})

it('renders the full shell, help and recovery without a phone or a fake call link', async () => {
  for (const render of [() => RootLayout({ params: Promise.resolve({}), children: createElement('main') }), ContactPage, HomePage, ResetRequestPage]) {
    mocks.getBrand.mockResolvedValueOnce({ ...identity, phone: '' })
    const html = renderToStaticMarkup(await render())
    expect(html).toContain(identity.email)
    expect(html).not.toMatch(/tel:|or call[ .<]|Phone:/i)
  }
})