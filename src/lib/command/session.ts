import type { Dashboard, ReplacementMatch, Reports, Sheet } from './query'
import type { Slot } from './model'

type ViewData = { dashboard: Dashboard; match: ReplacementMatch; sheet: Sheet; reports: Reports }
type View = keyof ViewData
type DetailView = Exclude<View, 'dashboard'>
type Detail = { [V in DetailView]: { view: V; data: ViewData[V] } }[DetailView]
type Action = { electionId: string; shiftId: string; revision: string; volunteerId: string; slot: Slot; action: 'assign' | 'draft' }
type RequestLane = 'dashboard' | 'detail' | 'action'
export type CommandDraft = { url: string; volunteerId: string; slot: Slot }
type Snapshot = {
  state: 'loading' | 'ready' | 'paused' | 'denied' | 'error'
  dashboard: Dashboard | null
  detail: Detail | null
  detailLoading: boolean
  actionLoading: boolean
  message: string | null
  draft: CommandDraft | null
}

export const initialCommandSnapshot: Snapshot = {
  state: 'loading', dashboard: null, detail: null, detailLoading: false, actionLoading: false, message: null, draft: null,
}

export const COMMAND_INTERVAL_MS = 15_000
const endpoint = '/admin/command/data'

export function createCommandSession(viewerId: string, fetcher: typeof fetch = fetch) {
  let snapshot = initialCommandSnapshot
  let election: string | undefined
  const listeners = new Set<() => void>()
  const lanes: Partial<Record<RequestLane, AbortController>> = {}
  const notify = (patch: Partial<Snapshot>) => {
    snapshot = { ...snapshot, ...patch }
    for (const listener of listeners) listener()
  }
  const cancel = (lane: RequestLane) => {
    lanes[lane]?.abort()
    delete lanes[lane]
  }
  const blocked = () => snapshot.state === 'paused' || snapshot.state === 'denied'
  const reset = (state: Snapshot['state']) => {
    cancel('dashboard'); cancel('detail'); cancel('action')
    notify({ ...initialCommandSnapshot, state })
  }
  const deny = () => reset('denied')

  async function request(lane: RequestLane, url: string, body: Action | undefined, done: (value: unknown) => void) {
    if (blocked()) return
    cancel(lane)
    const controller = new AbortController()
    lanes[lane] = controller
    const isCurrent = () => lanes[lane] === controller && !blocked()
    const timer = setTimeout(() => controller.abort(), 12_000)
    try {
      const response = await fetcher(url, {
        cache: 'no-store', redirect: 'manual', credentials: 'same-origin', signal: controller.signal,
        headers: { 'x-command-viewer': viewerId, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
      })
      if (!isCurrent()) return
      // Next's proxy redirects if the cookie was removed; fetch returns an opaque redirect.
      if ([401, 403].includes(response.status) || response.type === 'opaqueredirect' ||
          (response.status >= 300 && response.status < 400)) { deny(); return }
      const value: unknown = await response.json().catch(() => null)
      if (!isCurrent()) return
      if (!response.ok) {
        if (lane === 'dashboard' && response.status === 404) election = undefined
        throw new Error(readString(value, 'message') ?? 'Refresh to try again.')
      }
      done(value)
    } catch (error) {
      if (!isCurrent()) return
      if (lane === 'dashboard') reset('error') // Never leave private data visible on an unverifiable read.
      else notify({ message: error instanceof Error && !controller.signal.aborted ? error.message : 'Command request was interrupted. Refresh and try again.' })
    } finally {
      clearTimeout(timer)
      if (lanes[lane] === controller) {
        delete lanes[lane]
        if (lane === 'detail') notify({ detailLoading: false })
        if (lane === 'action') notify({ actionLoading: false })
      }
    }
  }

  function refresh(next?: string, force = false) {
    if (blocked()) return
    if (next && election !== next) {
      election = next
      reset('loading')
    }
    if (lanes.dashboard && !force) return
    return request('dashboard', url('dashboard', election ? { election } : {}), undefined, (value) => {
      const dashboard = viewData('dashboard', value)
      election = dashboard.election?.id ?? election
      notify({ dashboard, state: 'ready' })
    })
  }

  function closeDetail() {
    cancel('detail'); cancel('action')
    notify({ detail: null, detailLoading: false, actionLoading: false, message: null, draft: null })
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
    refresh,
    closeDetail,
    deny,
    pause() { if (snapshot.state !== 'denied') reset('paused') },
    resume() { if (snapshot.state === 'paused') notify({ state: 'loading' }); return refresh() },
    detail<V extends DetailView>(view: V, search: Record<string, string>) {
      if (blocked()) return
      cancel('action')
      notify({ detailLoading: true, detail: null, actionLoading: false, message: null, draft: null })
      return request('detail', url(view, search), undefined, (value) => {
        notify({ detail: { view, data: viewData(view, value) } as Detail })
      })
    },
    act(body: Action) {
      if (blocked() || lanes.action) return
      notify({ actionLoading: true, message: null, draft: null })
      return request('action', endpoint, body, (value) => {
        if (body.action === 'draft') {
          const draft = readString(value, 'draft')
          if (!draft?.startsWith('mailto:')) throw new Error('No draft was returned.')
          notify({ draft: { url: draft, volunteerId: body.volunteerId, slot: body.slot } })
        } else {
          closeDetail()
          notify({ message: readString(value, 'message') ?? 'Assignment saved.' })
          void refresh(undefined, true)
        }
      })
    },
  }
}

function url(view: View, query: Record<string, string>) {
  return `${endpoint}?${new URLSearchParams({ view, ...query })}`
}

function readString(value: unknown, key: string) {
  if (!value || typeof value !== 'object') return undefined
  const item = (value as Record<string, unknown>)[key]
  return typeof item === 'string' ? item : undefined
}

function viewData<V extends View>(view: V, value: unknown): ViewData[V] {
  if (!value || typeof value !== 'object' || !('view' in value) || value.view !== view ||
      !('data' in value) || !value.data || typeof value.data !== 'object') throw new Error('Unexpected command response.')
  return value.data as ViewData[V]
}
