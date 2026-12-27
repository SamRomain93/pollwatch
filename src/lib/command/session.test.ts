import { describe, expect, it, vi } from 'vitest'
import { createCommandSession } from './session'

function queue() {
  const pending: ((value: Response) => void)[] = []
  const send = vi.fn<typeof fetch>(() => new Promise((resolve) => pending.push(resolve)))
  const session = createCommandSession('authorized-viewer', send)
  const complete = (index: number, view: string, data: object) => pending[index](Response.json({ view, data }))
  return { session, send, pending, complete }
}

describe('live command session', () => {
  it('uses uncached same-origin reads and clears the command snapshot on an auth refusal', async () => {
    const { session, send, pending, complete } = queue()
    const first = session.refresh()
    complete(0, 'dashboard', { generatedAt: 'first' })
    await first
    expect(session.getSnapshot().dashboard?.generatedAt).toBe('first')
    expect(send).toHaveBeenCalledExactlyOnceWith('/admin/command/data?view=dashboard', expect.objectContaining({
      cache: 'no-store', redirect: 'manual', credentials: 'same-origin', headers: { 'x-command-viewer': 'authorized-viewer' },
    }))
    const sheet = session.detail('sheet', { election: 'first' })
    complete(1, 'sheet', { selectedDate: 'today' })
    await sheet
    const poll = session.refresh()
    pending[2](new Response(null, { status: 403 }))
    await poll
    expect(session.getSnapshot()).toMatchObject({ dashboard: null, detail: null, state: 'denied' })
    await session.refresh()
    expect(send).toHaveBeenCalledTimes(3)
  })

  it('does not accept old responses after logout or after the tab becomes visible again', async () => {
    const { session, pending, complete } = queue()
    const stale = session.refresh()
    const inFlightSheet = session.detail('sheet', { election: 'first' })
    session.pause()
    const restored = session.resume()
    complete(2, 'dashboard', { generatedAt: 'fresh' })
    await restored
    complete(0, 'dashboard', { generatedAt: 'stale' })
    pending[1](new Response(null, { status: 403 }))
    await Promise.all([stale, inFlightSheet])
    expect(session.getSnapshot()).toMatchObject({ dashboard: { generatedAt: 'fresh' }, detail: null, state: 'ready' })
    const next = session.refresh()
    session.deny()
    complete(3, 'dashboard', { generatedAt: 'after sign-out' })
    await next
    expect(session.getSnapshot()).toMatchObject({ dashboard: null, detail: null, state: 'denied' })
  })

  it('treats a proxy redirect after cookie deletion as a logout', async () => {
    const { session, pending } = queue()
    const refresh = session.refresh()
    pending[0](Response.redirect('https://example.test/sign-in'))
    await refresh
    expect(session.getSnapshot().state).toBe('denied')
  })

  it('binds a draft to the exact selected person and slot', async () => {
    const { session, pending } = queue()
    const action = session.act({ revision: 'a'.repeat(64), electionId: 'e', shiftId: 's', volunteerId: 'person', slot: 'backup', action: 'draft' })
    pending[0](Response.json({ draft: 'mailto:fixture@example.test' }))
    await action
    expect(session.getSnapshot().draft).toEqual({ url: 'mailto:fixture@example.test', volunteerId: 'person', slot: 'backup' })
  })

  it('replaces an already-running poll after an assignment succeeds', async () => {
    const { session, pending, complete } = queue()
    const stale = session.refresh()
    const action = session.act({ revision: 'a'.repeat(64), electionId: 'e', shiftId: 's', volunteerId: 'person', slot: 'primary', action: 'assign' })
    pending[1](Response.json({ message: 'Assigned' }))
    await action
    complete(2, 'dashboard', { generatedAt: 'after' })
    complete(0, 'dashboard', { generatedAt: 'before' })
    await stale
    await vi.waitFor(() => expect(session.getSnapshot().dashboard?.generatedAt).toBe('after'))
  })

  it('drops old election or draft responses and clears sensitive views on refresh failure', async () => {
    const { session, pending, complete } = queue()
    const early = session.refresh('early')
    const match = session.detail('match', { election: 'early', shift: '1' })
    const draft = session.act({ revision: 'a'.repeat(64), electionId: 'early', shiftId: '1', volunteerId: '1', slot: 'primary', action: 'draft' })
    const late = session.refresh('late')
    complete(3, 'dashboard', { generatedAt: 'late' })
    await late
    complete(0, 'dashboard', { generatedAt: 'early' })
    complete(1, 'match', { siteName: 'early' })
    pending[2](Response.json({ draft: 'mailto:discard@example.test' }))
    await Promise.all([early, match, draft])
    expect(session.getSnapshot()).toMatchObject({ dashboard: { generatedAt: 'late' }, detail: null, draft: null })
    const poll = session.refresh()
    pending[4](new Response(null, { status: 500 }))
    await poll
    expect(session.getSnapshot()).toMatchObject({ dashboard: null, detail: null, state: 'error' })
  })
})
