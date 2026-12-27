import { beforeEach, expect, it, vi } from 'vitest'
const m = vi.hoisted(() => ({ getAdminContext: vi.fn(), select: vi.fn(), from: vi.fn(), orderBy: vi.fn(), limit: vi.fn() }))
vi.mock('@/lib/auth/dal', () => ({ getAdminContext: m.getAdminContext }))
vi.mock('@/lib/db', () => ({ db: { select: m.select } }))
import { GET } from './route'
beforeEach(() => {
  vi.resetAllMocks()
  m.select.mockReturnValue({ from: m.from })
  m.from.mockReturnValue({ orderBy: m.orderBy })
  m.orderBy.mockResolvedValue([{ firstName: '=QA', lastName: 'Test', email: 'qa@example.test', createdAt: new Date('2026-11-04T12:00:00Z'), consentText: 'Exact consent' }])
})
it('rejects unauthenticated reads before querying contacts', async () => {
  m.getAdminContext.mockResolvedValue(null)
  expect((await GET()).status).toBe(401)
  expect(m.select).not.toHaveBeenCalled()
})
it('rejects scoped captains even if they can read volunteers', async () => {
  m.getAdminContext.mockResolvedValue({ can: (cap: string) => cap === 'volunteers.read' })
  expect((await GET()).status).toBe(403)
  expect(m.select).not.toHaveBeenCalled()
})
it('exports consent and unverified status with spreadsheet escaping and no cache', async () => {
  m.getAdminContext.mockResolvedValue({ can: () => true })
  const response = await GET()
  const csv = await response.text()
  expect(response.status).toBe(200)
  expect(response.headers.get('cache-control')).toBe('no-store')
  expect(csv).toContain("'=QA")
  expect(csv).toContain('unverified')
  expect(csv).toContain('Exact consent')
})
