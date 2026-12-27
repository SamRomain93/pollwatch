import { expect, it, vi } from 'vitest'
import { ELECTION_TZ } from '../time'

const scope = vi.hoisted(() => ({ owner: false, install: vi.fn(), change: vi.fn() }))
vi.mock('../auth/dal', () => ({
  getAdminContext: async () => ({ can: (c: string) => scope.owner && c === 'setup.manage' }),
}))
vi.mock('../admin/audit', () => ({ writeAudit: vi.fn() }))
vi.mock('../forms/rejections', () => ({ recordFormRejection: vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('../setup/install', () => ({ install: scope.install }))
vi.mock('../admin/setup', () => ({
  changeEnrollment: scope.change,
  createElection: async (plan: unknown) => scope.install(plan),
}))

const draft = {
  zone: ELECTION_TZ, defaultState: 'ZZ',
  dayCsv: 'name,street,city\nCenter,First Ave,Town',
  earlyCsv: '',
  election: {
    name: 'Example schedule',
    kind: 'special',
    slug: 'example',
    electionDate: '2098-09-08',
    electionDayShifts: [{ start: '08:00', end: '12:00' }],
  },
}
it('rechecks permissions and recomputes the reviewed schedule without accepting an open flag', async () => {
  const actions = await import('../../app/admin/actions')
  expect(typeof actions.importSchedule).toBe('function')
  const form = new FormData()
  form.set('schedule', JSON.stringify(draft))
  expect((await actions.importSchedule(null, form)).ok).toBe(false)
  form.set('electionId', 'a1c2e0f3-9977-4698-8858-78e73bfcbca6')
  form.set('open', 'yes')
  expect((await actions.changeSignups(null, form)).ok).toBe(false)
  expect(scope.change).not.toHaveBeenCalled()
  scope.owner = true
  for (const bad of [
    { ...draft, zone: 'Different' },
    { ...draft, defaultState: 'not a state' },
    { ...draft, dayCsv: '' },
    { ...draft, election: { ...draft.election, shiftSignupsOpen: true } },
  ]) {
    form.set('schedule', JSON.stringify(bad))
    expect((await actions.importSchedule(null, form)).ok).toBe(false)
  }
  expect(scope.install).not.toHaveBeenCalled()
  scope.install.mockResolvedValue('a1c2e0f3-9977-4698-8858-78e73bfcbca6')
  form.set('schedule', JSON.stringify(draft))
  expect((await actions.importSchedule(null, form)).ok).toBe(true)
  expect(scope.install.mock.calls[0][0]).toMatchObject({
    shiftCount: 1,
    sites: { election_day: [{ state: 'ZZ' }] },
    cycles: [{ values: { shiftSignupsOpen: false } }],
  })
})
