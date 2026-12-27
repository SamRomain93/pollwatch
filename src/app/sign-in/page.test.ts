import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ getSessionUser: vi.fn(), nextElection: vi.fn() }))
vi.mock('@/lib/auth/session', () => ({ getSessionUser: m.getSessionUser }))
vi.mock('@/lib/queries/elections', () => ({ nextElection: m.nextElection }))
vi.mock('./sign-in-form', () => ({ SignInForm: () => null }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error('redirect:' + url) } }))
import SignInPage from './page'

beforeEach(() => {
  m.getSessionUser.mockResolvedValue(null)
  m.nextElection.mockResolvedValue(null)
})
const props = { params: Promise.resolve({}), searchParams: Promise.resolve({}) }
it('does not promise activation mail from a closed-cycle interest form', async () => {
  const html = renderToStaticMarkup(await SignInPage(props))
  expect(html).not.toContain('we will send a fresh link')
  expect(html).not.toContain('submit the registration form again')
  expect(html).toContain('href="/interest"')
  expect(html).toContain('href="/contact"')
  expect(html).toContain('does not create an account or send a confirmation link')
})
it('retains the registration and resend guidance when an election is open', async () => {
  m.nextElection.mockResolvedValue({ id: 'open-fixture' })
  const html = renderToStaticMarkup(await SignInPage(props))
  expect(html).toContain('href="/register"')
  expect(html).toContain('we will send a fresh link')
})
it('preserves the signed-in destination', async () => {
  m.getSessionUser.mockResolvedValue({ userId: 'existing-fixture' })
  await expect(SignInPage(props)).rejects.toThrow('redirect:/my-shifts')
})
