import { expect, it, vi } from 'vitest'
import { observeCommandLifecycle } from './lifecycle'

it('suspends hidden documents before restoration and refuses in-flight data on sign-out', () => {
  const page = Object.assign(new EventTarget(), { visibilityState: 'visible' })
  const win = new EventTarget()
  const channel = Object.assign(new EventTarget(), { postMessage: vi.fn() })
  const session = { pause: vi.fn(), resume: vi.fn(), deny: vi.fn() }
  const stop = observeCommandLifecycle({ page, win, channel, session, isSignOut: (event) => event.type === 'submit' })
  expect(session.resume).toHaveBeenCalledTimes(1)
  page.visibilityState = 'hidden'
  page.dispatchEvent(new Event('visibilitychange'))
  win.dispatchEvent(new Event('pagehide'))
  expect(session.pause).toHaveBeenCalledTimes(2)
  page.visibilityState = 'visible'
  win.dispatchEvent(new Event('pageshow'))
  expect(session.resume).toHaveBeenCalledTimes(2)
  page.dispatchEvent(new Event('submit'))
  expect(session.deny).toHaveBeenCalledTimes(1)
  expect(channel.postMessage).toHaveBeenCalledWith('invalidate')
  channel.dispatchEvent(new MessageEvent('message', { data: 'invalidate' }))
  expect(session.deny).toHaveBeenCalledTimes(2)
  stop()
  win.dispatchEvent(new Event('pageshow'))
  expect(session.resume).toHaveBeenCalledTimes(2)
})
