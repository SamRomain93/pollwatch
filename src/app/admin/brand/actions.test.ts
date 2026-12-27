import { beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  context: vi.fn(), save: vi.fn(), audit: vi.fn(), revalidate: vi.fn(), reject: vi.fn(),
}))
vi.mock('@/lib/auth/dal', () => ({ getAdminContext: mocks.context }))
vi.mock('@/lib/brand', () => ({ saveBrand: mocks.save }))
vi.mock('@/lib/admin/audit', () => ({ writeAudit: mocks.audit }))
vi.mock('@/lib/forms/rejections', () => ({ recordFormRejection: mocks.reject }))
vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidate }))

import { updateBrand } from './mutation'

const form = () => {
  const data = new FormData()
  data.set('name', 'New Organizer')
  data.set('SITE_URL', 'https://untrusted.example.test')
  return data
}

beforeEach(() => vi.resetAllMocks())

it('rechecks the owner capability at mutation time and never writes on a stale request', async () => {
  mocks.context.mockResolvedValueOnce({ user: { userId: 'owner-id' }, role: 'owner', can: () => true })
  expect(await updateBrand(form())).toMatchObject({ ok: true })
  expect(mocks.save).toHaveBeenCalledOnce()
  expect(mocks.save).toHaveBeenCalledWith({ name: 'New Organizer' }, {}, 'owner-id')
  expect(mocks.revalidate).toHaveBeenCalledWith('/', 'layout')
  mocks.context.mockResolvedValueOnce({ user: { userId: 'owner-id' }, role: 'super', can: () => false })
  expect(await updateBrand(form())).toMatchObject({ ok: false })
  expect(mocks.save).toHaveBeenCalledOnce()
})

it('preserves images when a multipart form supplies empty file controls', async () => {
  mocks.context.mockResolvedValue({ user: { userId: 'owner-id' }, role: 'owner', can: () => true })
  const data = form()
  data.set('logo', new File([], 'blob', { type: 'application/octet-stream' }))
  data.set('favicon', new File([], ''))
  expect(await updateBrand(data)).toMatchObject({ ok: true })
  expect(mocks.save).toHaveBeenCalledWith({ name: 'New Organizer' }, {}, 'owner-id')
  data.set('logo', new File(['not an image'], 'logo.png', { type: 'image/png' }))
  expect(await updateBrand(data)).toMatchObject({ ok: false, field: 'logo' })
  expect(mocks.save).toHaveBeenCalledOnce()
})

it('blocks invalid owner inputs before persisting', async () => {
  mocks.context.mockResolvedValue({ user: { userId: 'owner-id' }, role: 'owner', can: () => true })
  const data = form()
  data.set('accent', '#eeeeee')
  expect(await updateBrand(data)).toMatchObject({ ok: false, field: 'accent' })
  expect(mocks.save).not.toHaveBeenCalled()
})
