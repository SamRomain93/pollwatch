import ExcelJS from 'exceljs'
import { beforeEach, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ getAdminContext: vi.fn(), getPolicy: vi.fn(), designationRows: vi.fn() }))
vi.mock('@/lib/auth/dal', () => ({ getAdminContext: m.getAdminContext }))
vi.mock('@/lib/policy', () => ({ getPolicy: m.getPolicy }))
vi.mock('@/lib/policy/designation-data', async (load) => ({ ...await load<typeof import('@/lib/policy/designation-data')>(), designationRows: m.designationRows }))
import { createDraft } from '@/lib/policy/model'
import { POST } from './route'

const electionId = '718b4e00-cd90-4d02-8f45-095ff96db87b'
const revision = 'dd6a4021-00ac-4d9f-982a-049729411c78'
function request(format: 'csv' | 'xlsx' = 'csv') {
  const form = new FormData()
  form.set('electionId', electionId)
  form.set('policyRevision', revision)
  form.set('format', format)
  form.set('includeBackups', 'on')
  form.append('field', 'firstName')
  form.append('field', 'precinct')
  form.set('order.firstName', '2')
  form.set('order.precinct', '1')
  form.set('label.firstName', '＝HYPERLINK("example")')
  form.set('label.precinct', 'Voter precinct')
  return form
}
const submit = (body: FormData) => POST(new Request('https://fixture.example.test/admin/designation/download', { method: 'POST', body: new URLSearchParams([...body].map(([key, value]) => [key, String(value)])) }))

beforeEach(() => {
  vi.resetAllMocks()
  m.getAdminContext.mockResolvedValue({ role: 'super', scope: { kind: 'county' }, can: () => true })
  const draft = createDraft()
  m.getPolicy.mockResolvedValue({ ...draft, revision, reviewed: true, fields: { ...draft.fields, precinct: 'optional' } })
  m.designationRows.mockResolvedValue([{ firstName: '  =1+1', precinct: '007' }])
})

it('denies regional captains before fetching configuration or county assignments', async () => {
  m.getAdminContext.mockResolvedValue({ role: 'captain', scope: { kind: 'regions' }, can: () => true })
  expect((await submit(request())).status).toBe(403)
  expect(m.getPolicy).not.toHaveBeenCalled()
  expect(m.designationRows).not.toHaveBeenCalled()
})

it('rejects requests for hidden fields and stale policies before querying', async () => {
  const hidden = request()
  hidden.append('field', 'birthdate')
  expect((await submit(hidden)).status).toBe(400)
  const stale = request()
  stale.set('policyRevision', 'stale')
  expect((await submit(stale)).status).toBe(409)
  expect(m.designationRows).not.toHaveBeenCalled()
})

it('generates only selected reordered CSV columns with inert cells and headers', async () => {
  const response = await submit(request())
  expect(response.status).toBe(200)
  expect(response.headers.get('cache-control')).toBe('no-store')
  expect(await response.text()).toContain(`Voter precinct,"'＝HYPERLINK(""example"")"\r\n007,'  =1+1`)
  expect(m.designationRows).toHaveBeenCalledWith(electionId, true, ['precinct', 'firstName'])
})

it('round-trips authored XLSX strings as typed text, not formulas', async () => {
  const response = await submit(request('xlsx'))
  expect(response.status).toBe(200)
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(await response.arrayBuffer())
  const sheet = workbook.getWorksheet('Designation')!
  expect(sheet.getCell('A2').value).toBe('007')
  expect(sheet.getCell('B1').value).toBe('＝HYPERLINK("example")')
  expect(sheet.getCell('B2').type).toBe(ExcelJS.ValueType.String)
  expect(sheet.getCell('B2').value).toBe('  =1+1')
})
it('withholds the download if policy changes during export generation', async () => {
  m.getPolicy.mockResolvedValueOnce({ ...createDraft('local'), revision, reviewed: true })
    .mockResolvedValueOnce(null)
  const response = await submit(request())
  expect(response.status).toBe(409)
  expect(response.headers.get('content-disposition')).toBeNull()
})
