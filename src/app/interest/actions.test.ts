import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  reserveInterestAttempt: vi.fn(), insert: vi.fn(), getPolicy: vi.fn(), withPolicyRevision: vi.fn(),
  values: vi.fn(), onConflictDoNothing: vi.fn(), returning: vi.fn(), getBrand: vi.fn(),
}))
vi.mock('@/lib/auth/rate-limit', () => mocks)
vi.mock('@/lib/brand', () => ({ getBrand: mocks.getBrand }))
vi.mock('@/lib/db', () => ({ db: { insert: mocks.insert } }))

vi.mock('@/lib/policy', () => ({ getPolicy: mocks.getPolicy, withPolicyRevision: mocks.withPolicyRevision }))
import { joinInterestList } from './actions'
import { InterestSurface } from './interest-surface'
import { DEFAULT_BRAND } from '@/lib/brand/profile'
import { INTEREST_CONSENT } from '@/lib/interest'
import { createDraft } from '@/lib/policy/model'
const policy = { ...createDraft(), interestOpen: true, reviewed: true, jurisdiction: 'Exampleton', contactEmail: 'office@example.test', privacyNotice: 'Privacy notice', terms: 'Terms', revision: 'reviewed-revision' }

function form(overrides: Record<string, string> = {}) {
  const data = new FormData()
  for (const [k, v] of Object.entries({ firstName: ' Test ', lastName: ' Watcher ', email: 'Test@EXAMPLE.test ', consent: 'on', website: '', policyRevision: policy.revision, ...overrides })) data.set(k, v)
  return data
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.getPolicy.mockResolvedValue(policy)
  mocks.withPolicyRevision.mockImplementation((_revision, work) => work(policy, { insert: mocks.insert }))
  mocks.reserveInterestAttempt.mockResolvedValue({ allowed: true })
  mocks.insert.mockReturnValue({ values: mocks.values })
  mocks.values.mockReturnValue({ onConflictDoNothing: mocks.onConflictDoNothing })
  mocks.onConflictDoNothing.mockReturnValue({ returning: mocks.returning })
  mocks.returning.mockResolvedValue([{ id: 'new-interest' }])
})

describe('save-only next-cycle interest action', () => {
  it('stores minimal normalized details and exact consent, not a volunteer or account', async () => {
    expect(await joinInterestList({ status: 'idle' }, form())).toEqual({ status: 'saved' })
    expect(mocks.values).toHaveBeenCalledWith({ firstName: 'Test', lastName: 'Watcher', email: 'test@example.test', consentText: INTEREST_CONSENT })
    expect(mocks.insert).toHaveBeenCalledTimes(1)
    expect(mocks.reserveInterestAttempt).toHaveBeenCalledWith('test@example.test')
  })
  it('requires an explicit unchecked-by-default consent', async () => {
    const result = await joinInterestList({ status: 'idle' }, form({ consent: '' }))
    expect(result.status).toBe('error')
    expect(result.errors?.consent).toBeTruthy()
    expect(mocks.insert).not.toHaveBeenCalled()
  })
  it('does not overwrite an existing interest or reveal whether an email is listed', async () => {
    mocks.returning.mockResolvedValue([])
    expect(await joinInterestList({ status: 'idle' }, form())).toEqual({ status: 'saved' })
    expect(mocks.onConflictDoNothing).toHaveBeenCalled()
  })
  it('rejects invalid or excessive fields before database access', async () => {
    for (const overrides of [{ email: 'bad' }, { firstName: 'x'.repeat(101) }, { lastName: '' }, { email: 'x'.repeat(256) + '@example.test' }] as Record<string, string>[]) {
      expect((await joinInterestList({ status: 'idle' }, form(overrides))).status).toBe('error')
    }
    expect(mocks.insert).not.toHaveBeenCalled()
  })
  it('rejects filled honeypot without a fake saved result', async () => {
    expect((await joinInterestList({ status: 'idle' }, form({ website: 'https://spam.test' }))).status).toBe('error')
    expect(mocks.insert).not.toHaveBeenCalled()
  })
  it('enforces the existing durable limiter', async () => {
    mocks.reserveInterestAttempt.mockResolvedValue({ allowed: false, message: 'Please wait.' })
    expect((await joinInterestList({ status: 'idle' }, form())).errors?._form).toBe('Please wait.')
    expect(mocks.insert).not.toHaveBeenCalled()
  })
  it('refuses an intake that could not be counted by the durable limiter', async () => {
    mocks.reserveInterestAttempt.mockRejectedValue(new Error('private budget read/write failure'))
    expect((await joinInterestList({ status: 'idle' }, form())).status).toBe('error')
    expect(mocks.insert).not.toHaveBeenCalled()
  })
  it('reports a storage failure without claiming saved or exposing backend details', async () => {
    mocks.returning.mockRejectedValue(new Error('secret database failure'))
    const result = await joinInterestList({ status: 'idle' }, form())
    expect(result.status).toBe('error')
    expect(JSON.stringify(result)).not.toContain('secret')
  })
})
it('blocks direct interest posts by default without consuming a rate-limit record', async () => {
  mocks.getPolicy.mockResolvedValue(null)
  expect((await joinInterestList({ status: 'idle' }, form())).errors?._form).toContain('not accepting')
  expect(mocks.reserveInterestAttempt).not.toHaveBeenCalled()
  expect(mocks.insert).not.toHaveBeenCalled()
})
it('rejects stale interest notices before writing', async () => {
  expect((await joinInterestList({ status: 'idle' }, form({ policyRevision: 'old-version' }))).errors?._form).toContain('changed')
  expect(mocks.insert).not.toHaveBeenCalled()
})
it('ignores all extra columns on the exempt intake', async () => {
  expect(await joinInterestList({ status: 'idle' }, form({ birthdate: 'fake', cellPhone: 'fake' }))).toEqual({ status: 'saved' })
  expect(mocks.values).toHaveBeenCalledWith({ firstName: 'Test', lastName: 'Watcher', email: 'test@example.test', consentText: INTEREST_CONSENT })
})

const brand = { ...DEFAULT_BRAND, name: 'Riverside Team', term: 'election observer' }
function brandedForm() {
  const html = renderToStaticMarkup(createElement(InterestSurface, { policy, brand }))
  const renderedNotice = html.match(/id="consent"[^>]*\/><span>([^<]+)<\/span>/)?.[1]
  const policyRevision = html.match(/name="policyRevision" value="([^"]+)"/)?.[1]
  expect(renderedNotice).toContain('Riverside Team may email me about future election observer opportunities')
  expect(policyRevision).toBeTruthy()
  return { renderedNotice, data: form({ policyRevision: policyRevision!, consentText: 'untrusted text' }) }
}

it('persists the exact owner-branded consent rendered by the form, not submitted wording', async () => {
  mocks.getBrand.mockResolvedValue(brand)
  const { renderedNotice, data } = brandedForm()
  expect(await joinInterestList({ status: 'idle' }, data)).toEqual({ status: 'saved' })
  expect(mocks.values).toHaveBeenCalledExactlyOnceWith({ firstName: 'Test', lastName: 'Watcher', email: 'test@example.test', consentText: renderedNotice })
})

it('rejects a stale owner identity or bare policy revision before reserving budget', async () => {
  const { data } = brandedForm()
  mocks.getBrand.mockResolvedValue({ ...brand, name: 'Different Team' })
  for (const posted of [data, form()]) {
    expect((await joinInterestList({ status: 'idle' }, posted)).errors?._form).toContain('changed')
  }
  expect(mocks.reserveInterestAttempt).not.toHaveBeenCalled()
  expect(mocks.insert).not.toHaveBeenCalled()
})

it('does not save if the policy changes in the guarded write', async () => {
  mocks.withPolicyRevision.mockResolvedValue(null)
  expect((await joinInterestList({ status: 'idle' }, form())).errors?._form).toContain('changed')
  expect(mocks.insert).not.toHaveBeenCalled()
})

it('does not record fallback wording when the branded notice cannot be resolved on submit', async () => {
  const { data } = brandedForm()
  expect((await joinInterestList({ status: 'idle' }, data)).errors?._form).toContain('changed')
  expect(mocks.reserveInterestAttempt).not.toHaveBeenCalled()
  expect(mocks.insert).not.toHaveBeenCalled()
})
