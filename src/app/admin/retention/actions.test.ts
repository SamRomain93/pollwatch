import { expect, it, vi } from 'vitest'
const auth = vi.hoisted(() => vi.fn())
vi.mock('@/lib/auth/dal', () => ({ getAdminContext: auth }))
vi.mock('@/lib/admin/audit', () => ({ writeAudit: vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
import { retentionAction } from './actions'

it.each(['save','preview','erase'])('refuses %s for a stale or non-owner session', async op => {
  const form = new FormData()
  form.set('op',op)
  for (const session of [null,{can: () => false}]) {
    auth.mockResolvedValue(session)
    expect(await retentionAction(null,form)).toMatchObject({ok:false,message:'You do not have access to that.'})
  }
})
