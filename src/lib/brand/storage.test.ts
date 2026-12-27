import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ read: vi.fn(), transaction: vi.fn(), write: vi.fn() }))
vi.mock('@/lib/db', () => ({ db: {
  select: () => ({ from: () => ({ where: io.read }) }),
  transaction: io.transaction,
} }))

import { getBrand, getBrandEditor, getBrandProfile, saveBrand } from './index'
import { DEFAULT_BRAND } from './profile'

beforeEach(() => vi.resetAllMocks())

it('uses safe defaults before setup or when stored profile is malformed', async () => {
  io.read.mockRejectedValueOnce(new Error('installer unavailable'))
  expect(await getBrand()).toMatchObject({ name: DEFAULT_BRAND.name, precinctLookupUrl: DEFAULT_BRAND.precinctLookupUrl })
  io.read.mockResolvedValueOnce([{ key: 'brand.profile.v1', value: '{"accent":"#fff8ef","name":"Unvalidated"}' }])
  expect((await getBrand()).name).toBe(DEFAULT_BRAND.name)
})

it('does not serve an empty editor if the private settings cannot be loaded', async () => {
  io.read.mockRejectedValueOnce(new Error('session interrupted'))
  await expect(getBrandEditor()).rejects.toThrow()
})

it('reads fresh allowlisted values and keeps mail copy out of the public response', async () => {
  io.read.mockResolvedValueOnce([{ key: 'brand.profile.v1', value: JSON.stringify({ name: 'Fictional Election Office', confirmationBody: 'Private template', SITE_URL: 'https://display.example.test' }) }])
  const published = await getBrand()
  expect(published.name).toBe('Fictional Election Office')
  expect(published).not.toHaveProperty('confirmationBody')
  expect(published).not.toHaveProperty('SITE_URL')
  io.read.mockResolvedValueOnce([{ key: 'brand.profile.v1', value: JSON.stringify({ name: 'Second Office', confirmationBody: 'New copy' }) }])
  expect(await getBrandProfile()).toMatchObject({ name: 'Second Office', confirmationBody: 'New copy' })
})

it('writes only private profile keys and does not rewrite unedited assets', async () => {
  const upsert = vi.fn(async () => {})
  io.transaction.mockImplementation(async (fn) => fn({ insert: () => ({ values: (row: unknown) => {
    io.write(row)
    return { onConflictDoUpdate: upsert }
  } }) }))
  await saveBrand({ name: 'Fictional Election Office' }, {}, 'fictional-owner')
  expect(io.transaction).toHaveBeenCalledOnce()
  expect(io.write).toHaveBeenCalledExactlyOnceWith({ key: 'brand.profile.v1', value: '{"name":"Fictional Election Office"}', updatedBy: 'fictional-owner', updatedAt: expect.any(Date) })
  expect(upsert).toHaveBeenCalledOnce()
})

it('retains organization and public email when an older profile has a non-dialable local number', async () => {
  io.read.mockResolvedValueOnce([{ key: 'brand.profile.v1', value: JSON.stringify({ name: 'Local Committee', phone: '555-0100', email: 'team@example.test' }) }])
  expect(await getBrand()).toMatchObject({ name: 'Local Committee', phone: '', email: 'team@example.test' })
})
