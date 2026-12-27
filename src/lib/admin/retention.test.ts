import { afterEach, expect, it, vi } from 'vitest'
import * as retention from './retention'

afterEach(() => vi.unstubAllEnvs())
it('does not silently allow automatic deletion or a broad cutoff', () => {
  expect(retention.DEFAULT_LIMITS).toEqual({ interests:0, volunteers:0, automatic:false })
  const limits = retention.limits
  for (const interests of [-1,1,29,30.2,3651,NaN,'30',null]) {
    expect(limits.safeParse({interests,volunteers:0,automatic:true}).success).toBe(false)
  }
  expect(limits.safeParse({interests:0,volunteers:0,automatic:true}).success).toBe(false)
  expect(limits.safeParse({interests:30,volunteers:365,automatic:false}).success).toBe(true)
})
it('requires exact confirmation and rejects wildcard and stale receipts', () => {
  expect(retention.erasure.safeParse({email:'*@example.test',confirm:'DELETE',receipt:'x'.repeat(64)}).success).toBe(false)
  expect(retention.erasure.safeParse({email:'person@example.test',confirm:'Delete',receipt:'f'.repeat(64)}).success).toBe(false)
  expect(retention.erasure.safeParse({email:'person@example.test',confirm:'DELETE',receipt:'f'.repeat(64)}).success).toBe(true)
})
it('does not expose retention to unauthenticated jobs', async () => {
  const { POST } = await import('@/app/api/cron/retention/route')
  const req = new Request('https://example.test/api/cron/retention',{method:'POST'})
  vi.stubEnv('CRON_SECRET','')
  expect((await POST(req)).status).toBe(503)
  vi.stubEnv('CRON_SECRET','x'.repeat(40))
  expect((await POST(req)).status).toBe(401)
})
