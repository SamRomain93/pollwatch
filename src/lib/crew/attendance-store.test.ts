import { beforeEach, describe, expect, it, vi } from 'vitest'
import { updateAttendance } from './crew-mutations'

const { txMock, fill, write, audit, events } = vi.hoisted(() => ({
  txMock: vi.fn(), fill: vi.fn(), write: vi.fn(), audit: vi.fn(), events: [] as string[],
}))
vi.mock('@/lib/db', () => ({ db: { transaction: txMock } }))
vi.mock('@/lib/shifts/fill', () => ({ fillVacancies: fill }))
vi.mock('@/lib/shifts/store', () => ({ withStaffing: (work: unknown) => txMock(work), bookingRefusal: async () => null }))
vi.mock('./store', () => ({ auditCrew: audit, profileFields: {} }))

const actor = { userId: 'id', username: 'crew', role: 'owner' as const, volunteerId: null, firstName: null, lastName: null, email: null }
function transaction(rows: unknown[][]) {
  txMock.mockImplementation(async callback => {
    const tx = {
      select: () => {
        const query = { innerJoin: () => query, where: () => ({ limit: () => rows.shift(), for: () => rows.shift() }) }
        return { from: () => query }
      },
      update: () => ({ set: write.mockImplementation(() => ({ where: () => { events.push('write') } })) }),
    }
    const result = await callback(tx)
    events.push('commit')
    return result
  })
}

beforeEach(() => {
  events.length = 0
  vi.resetAllMocks()
  fill.mockImplementation(() => { events.push('fill') })
})

describe('attendance orchestration', () => {
  it('fills vacancies only after committing the persisted no-show and audit', async () => {
    transaction([[{ shiftId: 'shift' }], [{ startsAt: new Date('2020-01-01') }], [{ id: 'a', attendance: 'pending', volunteerId: 'v' }]])
    expect(await updateAttendance(actor, 'a', 'e', 'no_show')).toHaveProperty('message', 'No-show recorded. Vacancies checked.')
    expect(write).toHaveBeenCalledWith({ attendance: 'no_show', attendanceAt: expect.any(Date) })
    expect(audit).toHaveBeenCalledTimes(1)
    expect(fill).toHaveBeenCalledWith('shift')
    expect(events).toEqual(['write', 'commit', 'fill'])
  })
  it.each([true, false])('restores a qualified minimal registration only when confirmedEligibility is %s', async confirmedEligibility => {
    transaction([[{ shiftId: 'shift' }], [{ startsAt: new Date('2020-01-01') }],
      [{ id: 'a', attendance: 'no_show', volunteerId: 'v' }], [{ active: true, emailConfirmedAt: new Date(),
        trainedAt: new Date(), approval: 'approved', credential: 'issued', confirmedEligibility }]])
    const result = await updateAttendance(actor, 'a', 'e', 'reopen')
    if (confirmedEligibility) {
      expect(result).toHaveProperty('message', 'Attendance saved.')
      expect(write).toHaveBeenCalledWith({ attendance: 'pending', attendanceAt: null })
    } else {
      expect(result).toHaveProperty('error')
      expect(write).not.toHaveBeenCalled()
    }
    expect(fill).not.toHaveBeenCalled()
  })
  it('never records attendance or fills a shift from another election', async () => {
    transaction([[{ shiftId: 'shift' }], []])
    expect(await updateAttendance(actor, 'a', 'e', 'no_show')).toHaveProperty('error')
    expect(write).not.toHaveBeenCalled()
    expect(fill).not.toHaveBeenCalled()
  })
})
