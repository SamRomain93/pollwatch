import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ getSessionUser: vi.fn(), getPolicy: vi.fn(), getInstallationState: vi.fn(), nextElection: vi.fn(), getContent: vi.fn(), getContentMap: vi.fn(), listElections: vi.fn(), listLocations: vi.fn() }))
vi.mock('@/lib/installation/runtime', () => ({ getInstallationState: m.getInstallationState }))
vi.mock('@/lib/brand', async () => ({ getBrand: async () => ({ ...(await import('@/lib/brand/profile')).DEFAULT_BRAND, name: 'Neighborhood Team', term: 'election observer', termPlural: 'election observers' }) }))
vi.mock('@/lib/auth/session', () => ({ getSessionUser: m.getSessionUser }))
vi.mock('@/lib/queries/elections', () => ({ nextElection: m.nextElection, listElections: m.listElections }))
vi.mock('@/lib/content', () => ({ getContent: m.getContent, getContentMap: m.getContentMap }))
vi.mock('@/lib/queries/locations', () => ({ listLocations: m.listLocations }))
vi.mock('./actions', () => ({ joinInterestList: vi.fn() }))
vi.mock('@/app/register/actions', () => ({ register: vi.fn(), attachVolunteerProfile: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: vi.fn((url) => { throw new Error('redirect:' + url) }), usePathname: () => '/' }))

vi.mock('@/lib/policy', () => ({ getPolicy: m.getPolicy }))
import { createDraft } from '@/lib/policy/model'
import InterestPage from './page'
import RegisterPage from '@/app/register/page'
import HomePage from '@/app/page'

beforeEach(() => {
  vi.clearAllMocks()
  m.getInstallationState.mockResolvedValue('installed')
  m.getSessionUser.mockResolvedValue(null)
  m.getPolicy.mockResolvedValue({ ...createDraft(), interestOpen: true, reviewed: true, jurisdiction: 'Exampleton', contactEmail: 'office@example.test', privacyNotice: 'Privacy notice', terms: 'Terms', revision: 'interest-revision' })
  m.nextElection.mockResolvedValue(null)
  m.listElections.mockResolvedValue([])
  m.listLocations.mockResolvedValue([])
  m.getContentMap.mockResolvedValue({ 'home.h1': 'Choose shifts', 'home.lede': 'Pick dates now' })
  m.getContent.mockResolvedValue('legacy general email notice')
})

it('renders a real minimal interest form with no dates, credentials or shifts', async () => {
  const html = renderToStaticMarkup(await InterestPage())
  for (const name of ['firstName', 'lastName', 'email', 'consent']) expect(html).toContain('name="' + name + '"')
  for (const name of ['birthdate', 'street', 'cellPhone', 'password', 'precinct']) expect(html).not.toContain('name="' + name + '"')
  expect(html).not.toContain('checked=""')
  expect(html).toContain('not registration')
  expect(html).toContain('href="/sign-in"')
  expect(html).toContain('No email or text is sent when you submit')
})
it('replaces closed registration with the same real interest form', async () => {
  const html = renderToStaticMarkup(await RegisterPage())
  expect(html).toContain('name="email"')
  expect(html).toContain('Join the interest list')
  expect(html).not.toContain('Step 1 of 3')
})
it('preserves the existing volunteer sign-in destination', async () => {
  m.getSessionUser.mockResolvedValue({ volunteerId: 'old-id' })
  await expect(RegisterPage()).rejects.toThrow('redirect:/my-shifts')
})
it('uses interest-only home copy when no election is open, even with legacy editable prose', async () => {
  const html = renderToStaticMarkup(await HomePage())
  expect(html).toContain('Join the next-cycle interest list')
  expect(html).toContain('href="/interest"')
  expect(html).not.toContain('Choose shifts')
  expect(html).not.toContain('Pick dates now')
  expect(html).not.toContain('Register for the next cycle')
})
it('redirects to install before reading session, policy, wording or elections when not installed', async () => {
  m.getInstallationState.mockResolvedValue('needs-owner')
  await expect(HomePage()).rejects.toThrow('redirect:/install')
  for (const lookup of [m.getSessionUser, m.getPolicy, m.getContentMap, m.listElections, m.listLocations]) expect(lookup).not.toHaveBeenCalled()
})
it('advertises neither interest nor registration if collection policy does not permit it', async () => {
  m.getPolicy.mockResolvedValue(null)
  const html = renderToStaticMarkup(await HomePage())
  expect(html).toContain('Sign in')
  expect(html).not.toMatch(/href="\/(interest|register)"|Join our interest list/)
})
it('uses scheduled days and asymmetric slot totals without counting closed dates or inventing polling hours', async () => {
  m.getPolicy.mockResolvedValue(null)
  m.listElections.mockResolvedValue([{
    id: 'custom', slug: 'custom', name: 'City election', electionDate: '2099-11-12',
    earlyVotingStart: '2099-10-20', earlyVotingEnd: '2099-11-10', shiftSignupsOpen: true,
    earlyVotingShifts: [{ start: '09:00', end: '18:00' }], electionDayShifts: [],
    primarySlots: 5, backupSlots: 2, totalSlots: 7, shiftDays: 3,
  }])
  m.listLocations.mockResolvedValue([{ precincts: [] }])
  const html = renderToStaticMarkup(await HomePage())
  expect(html).toContain('3 scheduled days')
  expect(html).toContain('Primary slots: 5')
  expect(html).toContain('Backup slots: 2')
  expect(html).toContain('Total slots: 7')
  expect(html).toContain('Shift times vary by location and date')
  expect(html).toContain('href="/polling-locations/custom/early-voting"')
  expect(html).not.toMatch(/polls open|9:00|7:00|href="\/register"/)
})
it('does not offer ended early voting as available on an otherwise open election', async () => {
  m.listElections.mockResolvedValue([{
    id: 'custom', slug: 'custom', name: 'City election', electionDate: '2099-11-12',
    earlyVotingStart: '2020-10-20', earlyVotingEnd: '2020-11-10', shiftSignupsOpen: true,
    primarySlots: 5, backupSlots: 2, totalSlots: 7, shiftDays: 3,
  }])
  m.listLocations.mockImplementation(async (kind) => kind === 'early_voting' ? [{ precincts: [] }] : [])
  const html = renderToStaticMarkup(await HomePage())
  expect(html).toContain('Early voting election observer sign-ups are closed')
  expect(html).not.toMatch(/href="\/polling-locations\/custom\/early-voting"|2020/)
})
it('shows no input at either public intake surface before policy setup', async () => {
  m.getPolicy.mockResolvedValue(null)
  for (const page of [InterestPage, RegisterPage]) {
    const html = renderToStaticMarkup(await page())
    expect(html).toContain('not accepting')
    expect(html).not.toContain('name="email"')
  }
})
it('renders reviewed registration fields but does not show hidden questions or require SMS', async () => {
  const draft = createDraft()
  m.nextElection.mockResolvedValue({ id: 'election', name: 'Exampleton election', electionDate: '2099-11-04', designationDeadlineEarlyVoting: null, designationDeadlineElectionDay: null })
  m.getPolicy.mockResolvedValue({ ...draft, revision: 'registration-revision', reviewed: true,
    registrationOpen: true, jurisdiction: 'Exampleton', contactEmail: 'office@example.test', privacyNotice: 'Privacy notice', terms: 'Terms',
    eligibilityText: 'I meet the confirmed rules.', registrationConsent: 'I agree to the registration notice.',
    fields: { ...draft.fields, precinct: 'required', cellPhone: 'optional' }, smsConsent: 'I agree to reminders by SMS.',
    questions: [{ id: 'not-collected', label: 'Do not display this', mode: 'hidden', kind: 'text' }],
  })
  const html = renderToStaticMarkup(await RegisterPage())
  expect(html).toContain('Register as an election observer')
  expect(html).toContain('name="precinct"')
  expect(html).not.toContain('name="birthdate"')
  expect(html).not.toContain('Do not display this')
  expect(html).toContain('href="/privacy"')
  expect(html).toContain('href="/terms"')
  const optIn = html.match(/<input[^>]*name="smsConsent"[^>]*>/)?.[0]
  expect(optIn).toBeDefined()
  expect(optIn).not.toMatch(/required|checked/)
})
