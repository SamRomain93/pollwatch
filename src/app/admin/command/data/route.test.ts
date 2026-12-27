import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GET, POST } from './route'

const mocks = vi.hoisted(() => ({
  context: vi.fn(), dashboard: vi.fn(), match: vi.fn(), sheet: vi.fn(), reports: vi.fn(),
  contact: vi.fn(), assign: vi.fn(),
}))
vi.mock('@/lib/auth/dal', () => ({ getAdminContext: mocks.context }))
vi.mock('@/lib/command/query', () => ({
  readDashboard: mocks.dashboard, readMatch: mocks.match, readSheet: mocks.sheet,
  readReports: mocks.reports, readContact: mocks.contact,
}))
vi.mock('@/app/admin/actions', () => ({ assignShift: mocks.assign }))

const electionId = '9265c81e-a175-4051-8878-27c337de3a62'
const shiftId = '76105e98-d97c-41b9-9443-7ab4d69324b7'
const volunteerId = '4543edbe-cc74-4f69-a929-75d48a1059bf'
const actor = { user: { userId: 'viewer' }, scope: { kind: 'county' }, can: () => true }
const root = 'https://example.test/admin/command/data'
const revision = 'a'.repeat(64)
const assignment = { electionId, shiftId, volunteerId, slot: 'primary', action: 'assign', revision }
const candidate = { id: volunteerId, name: 'Test Volunteer', waitlisted: true }
const match = {
  revision,
  primaryOpen: 1, backupOpen: 1, primary: 0, canAssign: true, candidates: [candidate],
  shift: { startsAt: '2027-01-05T16:30:00Z', endsAt: '2027-01-05T18:30:00Z' }, siteName: 'Test site',
}

function request(params = '', viewer = 'viewer') {
  return new Request(`${root}${params}`, { headers: { 'x-command-viewer': viewer } })
}
function action(data = assignment, origin = 'https://example.test') {
  return new Request(root, { method: 'POST', headers: {
    origin, 'x-command-viewer': 'viewer', 'content-type': 'application/json',
  }, body: JSON.stringify(data) })
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.context.mockResolvedValue(actor)
})

describe('command request boundary', () => {
  it('never reads command data without current county users.manage authorization', async () => {
    for (const context of [null, { ...actor, scope: { kind: 'regions' } }, { ...actor, can: () => false }]) {
      mocks.context.mockResolvedValue(context)
      for (const url of ['', '?view=reports', `?view=sheet&election=${electionId}`, `?view=match&election=${electionId}&shift=${shiftId}`]) {
        const result = await GET(request(url))
        expect([401, 403]).toContain(result.status)
        expect(result.headers.get('cache-control')).toContain('no-store')
      }
      expect([401, 403]).toContain((await POST(action())).status)
    }
    for (const callback of [mocks.reports, mocks.dashboard, mocks.sheet, mocks.match, mocks.assign, mocks.contact]) expect(callback).not.toHaveBeenCalled()
  })

  it('rejects a browser rendered for a different viewer', async () => {
    expect((await GET(request('', 'previous-viewer'))).status).toBe(403)
    expect(mocks.dashboard).not.toHaveBeenCalled()
  })

  it('reads again for each poll and isolates confidential sheet data from ordinary dashboard responses', async () => {
    mocks.dashboard.mockResolvedValueOnce({ generatedAt: 'first' }).mockResolvedValueOnce({ generatedAt: 'second' })
    mocks.sheet.mockResolvedValue({ phone: 'not on the dashboard' })
    for (const generatedAt of ['first', 'second']) {
      const response = await GET(request())
      expect(response.headers.get('cache-control')).toMatch(/private, no-store/)
      expect(await response.json()).toEqual({ view: 'dashboard', data: { generatedAt } })
    }
    expect(mocks.sheet).not.toHaveBeenCalled()
    expect(await (await GET(request(`?view=sheet&election=${electionId}`))).json()).toEqual({ view: 'sheet', data: { phone: 'not on the dashboard' } })
  })

  it('validates parameters and refuses cross-origin actions before reading the roster', async () => {
    expect((await GET(request('?view=match&election=invalid&shift=invalid'))).status).toBe(400)
    expect((await POST(action(assignment, 'https://different.example.test'))).status).toBe(403)
    expect((await POST(action({ ...assignment, slot: 'other' }))).status).toBe(400)
    expect(mocks.match).not.toHaveBeenCalled()
  })

  it('refuses a stale match or slot before invoking existing assignment', async () => {
    for (const data of [{ ...match, revision: 'b'.repeat(64) }, { ...match, candidates: [] }, { ...match, primaryOpen: 0 }, { ...match, canAssign: false }]) {
      mocks.match.mockResolvedValue(data)
      expect((await POST(action())).status).toBe(409)
    }
    mocks.match.mockResolvedValue(match)
    expect((await POST(action({ ...assignment, slot: 'backup' }))).status).toBe(409)
    expect(mocks.assign).not.toHaveBeenCalled()
  })

  it('assigns only through the existing admin assignment action after a fresh eligible match', async () => {
    mocks.match.mockResolvedValue(match)
    mocks.assign.mockResolvedValue({ ok: true, message: 'Assigned' })
    expect(await (await POST(action())).json()).toEqual({ message: 'Assigned' })
    expect(mocks.match).toHaveBeenCalledWith(electionId, shiftId)
    expect(mocks.assign).toHaveBeenCalledExactlyOnceWith({ shiftId, volunteerId, slot: 'primary', revision, command: true })
  })

  it('stops before disclosing contact if the viewer loses authorization during the match read', async () => {
    mocks.context.mockResolvedValueOnce(actor).mockResolvedValueOnce(null)
    mocks.match.mockResolvedValue(match)
    expect((await POST(action({ ...assignment, action: 'draft' }))).status).toBe(401)
    expect(mocks.contact).not.toHaveBeenCalled()
  })

  it('returns an addressed, unsent draft for a revalidated open seat without assigning', async () => {
    mocks.match.mockResolvedValue({ ...match, canAssign: false })
    mocks.contact.mockResolvedValue('person+test@example.test')
    const response = await POST(action({ ...assignment, action: 'draft' }))
    const payload = await response.json()
    expect(payload.draft).toMatch(/^mailto:person%2Btest@example.test\?subject=/)
    expect(decodeURIComponent(payload.draft)).toContain('Test site')
    expect(mocks.assign).not.toHaveBeenCalled()
  })
})
