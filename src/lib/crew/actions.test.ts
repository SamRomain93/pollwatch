import { beforeEach, describe, expect, it, vi } from 'vitest'
import { importConfirm, inviteSelected, setAttendance } from '@/app/admin/crew/actions'
import { saveAvailability } from '@/app/availability/actions'

const mocks = vi.hoisted(() => ({ admin: vi.fn(), self: vi.fn(), policy: vi.fn(), confirm: vi.fn(), invites: vi.fn(), attendance: vi.fn(), availability: vi.fn() }))
vi.mock('@/lib/crew/access', () => ({ countyCrewAccess: mocks.admin, ownCrewAccess: mocks.self }))
vi.mock('@/lib/policy', () => ({ canCollect: mocks.policy }))
vi.mock('@/lib/crew/import-store', () => ({ confirmImport: mocks.confirm }))
vi.mock('@/lib/crew/invitations', () => ({ sendCrewInvites: mocks.invites }))
vi.mock('@/lib/crew/crew-mutations', () => ({ updateAttendance: mocks.attendance }))
vi.mock('@/lib/crew/availability-store', () => ({ writeAvailability: mocks.availability }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

const id = 'a9d7636f-ce72-4a5c-a547-35ec7935c3c9'
const personId = '87beba8e-615b-4330-8349-d8edfa99b2d3'
const own = { userId: id, volunteerId: personId }
function form(data: Record<string, string>) {
  const fd = new FormData()
  for (const [key, value] of Object.entries(data)) fd.set(key, value)
  return fd
}
beforeEach(() => {
  vi.resetAllMocks()
  mocks.policy.mockResolvedValue(true)
  mocks.admin.mockResolvedValue({ user: own })
  mocks.self.mockResolvedValue(own)
})

describe('crew write boundaries', () => {
  it('rejects an import confirmation when stale access has been revoked', async () => {
    mocks.admin.mockResolvedValue(null)
    expect(await importConfirm({}, form({ receipt: id, source: 'csv', attested: 'on' }))).toHaveProperty('error')
    expect(mocks.confirm).not.toHaveBeenCalled()
  })
  it('blocks attendance updates when policy is closed', async () => {
    mocks.policy.mockResolvedValue(false)
    expect(await setAttendance({}, form({ assignmentId: personId, electionId: id, operation: 'no_show' }))).toHaveProperty('error')
    expect(mocks.attendance).not.toHaveBeenCalled()
  })
  it('requires confirmation before granting a bulk invite request', async () => {
    const f = form({ electionId: id, volunteerIds: personId })
    expect(await inviteSelected({}, f)).toHaveProperty('error')
    expect(mocks.invites).not.toHaveBeenCalled()
    f.set('attested', 'on')
    f.append('volunteerIds', personId)
    mocks.invites.mockResolvedValue({ accepted: 1, simulated: 0, skipped: 0, unconfirmed: 0 })
    expect(await inviteSelected({}, f)).toHaveProperty('message')
    expect(mocks.invites).toHaveBeenCalledWith(own, id, [personId])
  })
  it('cannot use a posted volunteer id to save another volunteer’s availability', async () => {
    mocks.availability.mockResolvedValue({ message: 'saved' })
    const f = form({ volunteerId: id, electionId: id })
    f.append('day', '2026-11-01'); f.append('start', '08:00'); f.append('end', '12:00')
    expect(await saveAvailability({}, f)).toHaveProperty('message')
    expect(mocks.availability).toHaveBeenCalledWith(own, id, '2026-11-01,08:00,12:00')
  })
})
