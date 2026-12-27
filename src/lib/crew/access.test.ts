import { beforeEach, describe, expect, it, vi } from 'vitest'
import { countyCrewAccess, ownCrewAccess } from './access'

const { admin, session } = vi.hoisted(() => ({ admin: vi.fn(), session: vi.fn() }))
vi.mock('@/lib/auth/dal', () => ({ getAdminContext: admin }))
vi.mock('@/lib/auth/session', () => ({ getSessionUser: session }))

beforeEach(() => vi.resetAllMocks())

describe('crew request access', () => {
  it('rechecks the current county scope on every access', async () => {
    const county = { scope: { kind: 'county' }, can: (cap: string) => cap === 'users.manage' }
    admin.mockResolvedValueOnce(county).mockResolvedValueOnce({ ...county, scope: { kind: 'regions' } })
    expect(await countyCrewAccess()).toBe(county)
    expect(await countyCrewAccess()).toBeNull()
    expect(admin).toHaveBeenCalledTimes(2)
  })
  it('requires the actual current volunteer session', async () => {
    const volunteer = { userId: 'u', role: 'volunteer', volunteerId: 'mine' }
    session.mockResolvedValueOnce({ ...volunteer, role: 'owner' }).mockResolvedValueOnce(volunteer).mockResolvedValueOnce(null)
    expect(await ownCrewAccess()).toBeNull()
    expect(await ownCrewAccess()).toEqual(volunteer)
    expect(await ownCrewAccess()).toBeNull()
  })
})
