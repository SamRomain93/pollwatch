import { beforeEach, describe, expect, it, vi } from 'vitest'

import { GET as elections } from '@/app/api/v1/elections/route'
import { GET as sites } from '@/app/api/v1/sites/route'
import { GET as coverage } from '@/app/api/v1/coverage/route'
import { issueKey, revokeKey } from '@/app/admin/integrations/actions'
import { digestKey, newKey } from './keys'

const mock = vi.hoisted(() => ({
  session: vi.fn(), findScopes: vi.fn(), create: vi.fn(), revoke: vi.fn(),
  readElections: vi.fn(), readSites: vi.fn(), readCoverage: vi.fn(), revalidate: vi.fn(),
}))
vi.mock('@/lib/auth/session', () => ({ getSessionUser: mock.session }))
vi.mock('next/cache', () => ({ revalidatePath: mock.revalidate }))
vi.mock('./store', () => mock)

const id = '11111111-2222-4333-8444-555555555555'
const token = `pwk_${'A'.repeat(43)}`
const request = (url = 'https://example.test/api/v1/elections', auth = `Bearer ${token}`) =>
  new Request(url, { headers: { authorization: auth } })
const issueForm = (scope = 'elections:read') => {
  const form = new FormData()
  form.set('label', 'Reporting')
  form.append('scope', scope)
  return form
}

beforeEach(() => vi.resetAllMocks())

describe('scoped read API', () => {
  it('stores fixed-width digests of unpredictable bearer keys', () => {
    const key = newKey()
    expect(key).toMatch(/^pwk_[A-Za-z0-9_-]{43}$/)
    expect(newKey()).not.toBe(key)
    expect(digestKey(key)).toMatch(/^[a-f0-9]{64}$/)
    expect(digestKey(key)).toBe(digestKey(key))
    expect(digestKey(key)).not.toBe(digestKey(token))
  })

  it('denies missing, malformed or revoked keys before reading election data', async () => {
    expect((await elections(request(undefined, ''))).status).toBe(401)
    expect((await elections(request(undefined, 'Bearer garbage'))).status).toBe(401)
    expect(mock.findScopes).not.toHaveBeenCalled()
    mock.findScopes.mockResolvedValue(null)
    const denied = await elections(request())
    expect(denied.status).toBe(401)
    expect(denied.headers.get('www-authenticate')).toContain('Bearer')
    expect(denied.headers.get('cache-control')).toContain('no-store')
    expect(mock.findScopes).toHaveBeenCalledWith(digestKey(token))
    expect(mock.readElections).not.toHaveBeenCalled()
  })

  it('requires a separate explicit scope for sites and coverage', async () => {
    mock.findScopes.mockResolvedValue(['elections:read'])
    expect((await sites(request('https://example.test/api/v1/sites?election=example'))).status).toBe(403)
    expect((await coverage(request('https://example.test/api/v1/coverage?election=example'))).status).toBe(403)
    expect(mock.readSites).not.toHaveBeenCalled()
    expect(mock.readCoverage).not.toHaveBeenCalled()
  })

  it('pages bounded election reads and serializes only the approved fields', async () => {
    mock.findScopes.mockResolvedValue(['elections:read'])
    mock.readElections.mockResolvedValue([{ id, slug: '2026-test', name: 'Test election', kind: 'general', electionDate: '2026-11-03', earlyVotingStart: null, earlyVotingEnd: null, shiftSignupsOpen: false, signupsClosedNote: 'private sentinel' }])
    const result = await elections(request('https://example.test/api/v1/elections?limit=1&after=00000000-0000-4000-8000-000000000000'))
    expect(result.status).toBe(200)
    expect(mock.readElections).toHaveBeenCalledWith('00000000-0000-4000-8000-000000000000', 2)
    expect(await result.json()).toEqual({ data: [{ id, slug: '2026-test', name: 'Test election', kind: 'general', electionDate: '2026-11-03', earlyVotingStart: null, earlyVotingEnd: null, shiftSignupsOpen: false }], nextCursor: null })
    expect((await elections(request('https://example.test/api/v1/elections?limit=101'))).status).toBe(400)
  })

  it('does not serialize coverage identifiers or volunteer data', async () => {
    mock.findScopes.mockResolvedValue(['coverage:read'])
    mock.readCoverage.mockResolvedValue({ election: 'example', shifts: 2, primaryCapacity: 4, primaryFilled: 3, backupCapacity: 1, backupFilled: 0, volunteerId: id, attendance: 'no_show' })
    const result = await coverage(request('https://example.test/api/v1/coverage?election=example'))
    expect(await result.json()).toEqual({ data: { election: 'example', shifts: 2, primaryCapacity: 4, primaryFilled: 3, backupCapacity: 1, backupFilled: 0 } })
  })

  it('lists only the selected election’s public site fields and supplies a stable next cursor', async () => {
    mock.findScopes.mockResolvedValue(['sites:read'])
    const row = { id, slug: 'hall', name: 'Sample Hall', kind: 'early_voting', street: '100 Test Ave', city: 'Example', state: 'ZZ', postalCode: '00001' }
    mock.readSites.mockResolvedValue([{ ...row, notes: 'private sentinel' }, { ...row, id: 'ffffffff-ffff-4fff-8fff-ffffffffffff' }])
    const base = 'https://example.test/api/v1/sites'
    expect((await sites(request(base))).status).toBe(400)
    expect((await sites(request(`${base}?election=example&election=another`))).status).toBe(400)
    const result = await sites(request(`${base}?election=example&limit=1`))
    expect(mock.readSites).toHaveBeenCalledExactlyOnceWith('example', null, 2)
    expect(await result.json()).toEqual({ data: [row], nextCursor: id })
  })
})

describe('owner key management actions', () => {
  it('rechecks the owner session on issue and revoke', async () => {
    mock.session.mockResolvedValue({ userId: id, role: 'super' })
    const form = issueForm()
    form.set('id', id)
    expect((await issueKey(form)).message).toMatch(/Only the owner/)
    await revokeKey(form)
    expect(mock.create).not.toHaveBeenCalled()
    expect(mock.revoke).not.toHaveBeenCalled()
  })

  it('issues only explicit valid scopes, returns plaintext once and only persists the digest', async () => {
    mock.session.mockResolvedValue({ userId: id, role: 'owner' })
    mock.create.mockResolvedValue(true)
    expect((await issueKey(issueForm('volunteers:read'))).key).toBeUndefined()
    const result = await issueKey(issueForm())
    expect(result.key).toMatch(/^pwk_[A-Za-z0-9_-]{43}$/)
    expect(mock.create).toHaveBeenCalledExactlyOnceWith(id, 'Reporting', ['elections:read'], digestKey(result.key!))
    mock.create.mockResolvedValue(false)
    expect((await issueKey(issueForm())).key).toBeUndefined()
    const revoke = new FormData()
    revoke.set('id', id)
    await revokeKey(revoke)
    expect(mock.revoke).toHaveBeenCalledExactlyOnceWith(id, id)
  })
})
