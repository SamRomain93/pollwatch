import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import CommandPage from './page'

const mocks = vi.hoisted(() => ({ requireCapability: vi.fn(), redirect: vi.fn((path) => { throw new Error(path) }) }))
vi.mock('@/lib/auth/dal', () => ({ requireCapability: mocks.requireCapability }))
vi.mock('next/navigation', () => ({ redirect: mocks.redirect }))

describe('command page entry', () => {
  it('requires users.manage and a county context before rendering even the shell', async () => {
    mocks.requireCapability.mockResolvedValue({ scope: { kind: 'regions' } })
    await expect(CommandPage()).rejects.toThrow('/admin')
    expect(mocks.requireCapability).toHaveBeenCalledWith('users.manage')
  })

  it('renders a non-sensitive loading shell, not an embedded staffing payload', async () => {
    mocks.requireCapability.mockResolvedValue({ user: { userId: 'viewer' }, scope: { kind: 'county' } })
    const html = renderToStaticMarkup(await CommandPage())
    expect(html).toContain('Election command center')
    expect(html).toContain('Checking access')
    expect(html).not.toContain('CONFIDENTIAL')
  })
})
