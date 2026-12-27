import { beforeEach, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
const m = vi.hoisted(() => ({
  create: vi.fn(),
  edit: vi.fn(),
  context: vi.fn(),
  audit: vi.fn(),
  reject: vi.fn(),
}))
vi.mock('@/lib/auth/dal', () => ({ getAdminContext: m.context }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/admin/audit', () => ({ writeAudit: m.audit }))
vi.mock('@/lib/forms/rejections', () => ({ recordFormRejection: m.reject }))
vi.mock('@/lib/admin/volunteers', () => ({
  createVolunteer: m.create,
  updateVolunteerContact: m.edit,
  searchVolunteerOptions: vi.fn(),
}))
import { createVolunteer, updateVolunteer } from '../actions'
const scope = { kind: 'county' }
const can = vi.fn()
const data = {
  firstName: 'River',
  lastName: 'Fiction',
  email: 'river@example.test',
  policyRevision: randomUUID(),
  'question.some-field': 'Test answer',
}
beforeEach(() => {
  vi.resetAllMocks()
  can.mockImplementation((action) => action === 'volunteers.write')
  m.context.mockResolvedValue({ scope, can })
  m.create.mockResolvedValue({ ok: true, id: randomUUID(), name: 'River Fiction' })
  m.edit.mockResolvedValue({ ok: true, name: 'River Fiction', fields: ['firstName'] })
})
it('passes active policy fields and the actual scope to the write-time validator for paper entry and edit', async () => {
  const volunteerId = randomUUID()
  expect(await createVolunteer(data)).toMatchObject({ ok: true })
  expect(m.create).toHaveBeenCalledWith(scope, data)
  expect(await updateVolunteer({ ...data, volunteerId })).toMatchObject({ ok: true })
  expect(m.edit).toHaveBeenCalledWith(scope, volunteerId, data)
  expect(JSON.stringify(m.audit.mock.calls)).not.toContain(data['question.some-field'])
})
it('does not look up duplicates for regional paper submissions, even with edit permission', async () => {
  m.context.mockResolvedValue({ scope: { kind: 'regions', cities: ['Exampleton'] }, can })
  expect(await createVolunteer({ ...data, city: 'Exampleton' })).toMatchObject({ ok: false })
  expect(m.create).not.toHaveBeenCalled()
})

it('requires capability, valid revision and edit ID', async () => {
  await createVolunteer({ ...data, policyRevision: '' })
  await updateVolunteer({ ...data, volunteerId: 'invalid' })
  can.mockReturnValue(false)
  await createVolunteer(data)
  await updateVolunteer({ ...data, volunteerId: randomUUID() })
  expect(m.create).not.toHaveBeenCalled()
  expect(m.edit).not.toHaveBeenCalled()
  expect(m.reject).toHaveBeenCalledTimes(2)
})
it('preserves policy errors, not database exceptions', async () => {
  m.create.mockResolvedValueOnce({
    ok: false,
    reason: 'invalid',
    message: 'Please answer',
    field: 'question.some-field',
  })
  expect(await createVolunteer(data)).toMatchObject({
    ok: false,
    message: 'Please answer',
    field: 'question.some-field',
  })
  const logger = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  try {
    m.edit.mockRejectedValueOnce(Error('private-query-parameters'))
    expect(await updateVolunteer({ ...data, volunteerId: randomUUID() })).toMatchObject({
      ok: false,
    })
    expect(JSON.stringify(logger.mock.calls)).not.toContain('private-query-parameters')
  } finally {
    logger.mockRestore()
  }
})
