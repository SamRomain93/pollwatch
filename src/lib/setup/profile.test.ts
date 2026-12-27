import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
})

it('configures the organizer, consent, and winter and summer times without source edits', async () => {
  vi.stubEnv('NEXT_PUBLIC_ORG_NAME', 'Practice Observer Team')
  vi.stubEnv('NEXT_PUBLIC_ORG_STATE', 'ca')
  vi.stubEnv('NEXT_PUBLIC_ORG_EMAIL', 'team@example.test')
  vi.stubEnv('NEXT_PUBLIC_TIME_ZONE', 'America/Los_Angeles')
  const { ORG } = await import('../config')
  expect(ORG).toMatchObject({
    name: 'Practice Observer Team',
    state: 'CA',
    email: 'team@example.test',
  })
  expect((await import('../interest')).INTEREST_CONSENT).toContain(ORG.name)
  const { easternDateTimeToUtc, easternDateKey } = await import('../time')
  expect(easternDateTimeToUtc('2030-01-15', '09:30').toISOString()).toBe('2030-01-15T17:30:00.000Z')
  expect(easternDateTimeToUtc('2030-07-15', '09:30').toISOString()).toBe('2030-07-15T16:30:00.000Z')
  expect(easternDateKey(new Date('2030-07-15T05:01:00Z'))).toBe('2030-07-14')
})

it.each([
  ['ORG_NAME', 'Name\nOther'],
  ['ORG_EMAIL', 'bad'],
  ['PRECINCT_URL', 'javascript:alert(1)'],
  ['TIME_ZONE', 'Nowhere/Center'],
])('rejects invalid public setting %s', async (settingName, value) => {
  vi.stubEnv('NEXT_PUBLIC_' + settingName, value)
  await expect(import('../config')).rejects.toThrow(settingName)
})
