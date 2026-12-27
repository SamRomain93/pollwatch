type Bindings = {
  page: EventTarget & { readonly visibilityState: string }
  win: EventTarget
  channel?: EventTarget & { postMessage: (message: string) => void }
  session: { pause: () => void; resume: () => unknown; deny: () => void }
  isSignOut: (event: Event) => boolean
}

// Clear payloads, not just timers, before a page can enter the browser's back/forward cache.
export function observeCommandLifecycle({ page, win, channel, session, isSignOut }: Bindings) {
  const checkVisibility = () => { if (page.visibilityState === 'visible') void session.resume(); else session.pause() }
  const pause = () => session.pause()
  const submit = (event: Event) => {
    if (!isSignOut(event)) return
    session.deny()
    channel?.postMessage('invalidate')
  }
  const invalidate = (event: Event) => { if ((event as MessageEvent).data === 'invalidate') session.deny() }
  page.addEventListener('visibilitychange', checkVisibility)
  page.addEventListener('submit', submit, true)
  win.addEventListener('pagehide', pause)
  win.addEventListener('pageshow', checkVisibility)
  win.addEventListener('offline', pause)
  win.addEventListener('online', checkVisibility)
  channel?.addEventListener('message', invalidate)
  checkVisibility()
  return () => {
    page.removeEventListener('visibilitychange', checkVisibility)
    page.removeEventListener('submit', submit, true)
    win.removeEventListener('pagehide', pause)
    win.removeEventListener('pageshow', checkVisibility)
    win.removeEventListener('offline', pause)
    win.removeEventListener('online', checkVisibility)
    channel?.removeEventListener('message', invalidate)
    session.pause()
  }
}
