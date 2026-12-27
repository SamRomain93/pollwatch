import { afterEach, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const env = vi.hoisted(() => ({ owner: true, preview: vi.fn(), commit: vi.fn(), recipients: vi.fn(), send: vi.fn(), audit: vi.fn(), setup: vi.fn() }))
vi.mock('../auth/dal', () => ({ getAdminContext: async () => ({
  role: env.owner ? 'owner' : 'super', user: { userId: 'owner' },
  can: (capability: string) => env.owner && capability === 'setup.manage',
}) }))
vi.mock('../admin/audit', () => ({ writeAudit: env.audit }))
vi.mock('../forms/rejections', () => ({ recordFormRejection: vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('./storage', () => ({ previewChange: env.preview, commitChange: env.commit, loadNoticeRecipients: env.recipients }))
vi.mock('../notify/email', () => ({ sendEmail: env.send, emailSetup: env.setup }))

const electionId = 'fd76afe6-8d42-4938-8b14-029a625dd706'
const receipt = '1087cb10-5777-4b09-9643-2cd17f6d5255'
const form = () => {
  const data = new FormData()
  data.set('op', 'deadline')
  data.set('electionId', electionId)
  data.set('dayDeadline', '2098-11-03T17:30')
  return data
}
const apply = (draft: unknown, receiptId?: string) => {
  const data = new FormData()
  data.set('draft', JSON.stringify(draft))
  if (receiptId) data.set('receipt', receiptId)
  return data
}
const review = { title: 'Example election', recipients: 3 }
const normalizedDraft = { op: 'deadline', electionId, earlyDeadline: null, dayDeadline: '2098-11-03T17:30' }

afterEach(() => { vi.resetAllMocks(); env.owner = true })

it('requires a review receipt and fresh owner permission even for a posted apply form', async () => {
  const actions = await import('../../app/admin/schedule/actions')
  env.preview.mockResolvedValue({ receipt, review })
  const result = await actions.previewSchedule(null, form())
  expect(result).toMatchObject({ ok: true, data: { receipt, draft: normalizedDraft } })
  expect(await actions.applySchedule(null, apply(normalizedDraft))).toMatchObject({ ok: false })
  env.owner = false
  expect(await actions.applySchedule(null, apply(normalizedDraft, receipt))).toMatchObject({ ok: false })
  expect(env.commit).not.toHaveBeenCalled()
})

it('does not send on stale-plan rejection', async () => {
  const actions = await import('../../app/admin/schedule/actions')
  const { SetupError } = await import('../setup/sites')
  env.commit.mockRejectedValue(new SetupError('The schedule changed. Preview again.'))
  expect(await actions.applySchedule(null, apply(normalizedDraft, receipt))).toMatchObject({ ok: false, message: /preview again/i })
  expect(env.send).not.toHaveBeenCalled()
})

it('reports accepted, failed and suppressed notices separately after a committed revision', async () => {
  const actions = await import('../../app/admin/schedule/actions')
  const notice = { kind: 'closed', status: 'assignment', before: 'Your <old> shift', after: null }
  env.commit.mockResolvedValue({ subject: { type: 'election', id: electionId }, notices: [
    { personId: 'p1', ...notice }, { personId: 'p1', ...notice, before: 'Second shift' },
    { personId: 'p2', ...notice }, { personId: 'p3', ...notice },
  ] })
  env.setup.mockReturnValue({ ok: true, provider: 'resend' })
  env.recipients.mockResolvedValue([
    { id: 'p1', email: 'one@example.test', emailSuppressedAt: null },
    { id: 'p2', email: 'two@example.test', emailSuppressedAt: null },
    { id: 'p3', email: 'three@example.test', emailSuppressedAt: new Date() },
  ])
  env.send.mockResolvedValueOnce({ ok: true }).mockRejectedValueOnce(new Error('Provider offline'))
  const result = await actions.applySchedule(null, apply(normalizedDraft, receipt))
  expect(result).toMatchObject({ ok: true, data: { accepted: 1, failed: 1, skipped: 1 } })
  expect(env.send).toHaveBeenCalledTimes(2)
  expect(env.send.mock.calls[0][0].html).toContain('&lt;old&gt; shift')
  expect(env.send.mock.calls[0][0].text).toContain('Second shift')
  expect(JSON.stringify(result)).not.toContain('@example.test')
})

it('wires real forms to separate preview and confirmation actions', () => {
  const source = readFileSync('src/app/admin/schedule/forms.tsx', 'utf8')
  expect(source).toMatch(/useActionState\(previewSchedule, null\)/)
  expect(source).toMatch(/useActionState\(applySchedule, null\)/)
  expect(source).toMatch(/<form action=\{confirm\}/)
  expect(source).toMatch(/name="receipt"/)
})

it('renders the schedule editor with date, site, capacity and exclusion fields', async () => {
  const { Editor, Windows } = await import('../../app/admin/schedule/forms')
  const election = {
    id: electionId, name: 'Example election', electionDate: '2098-11-04',
    earlyVotingStart: '2098-10-31', earlyVotingEnd: '2098-11-03', earlyVotingShifts: [{ start: '08:00', end: '12:00' }],
    electionDayShifts: [], earlyDeadline: '', dayDeadline: '',
  }
  const html = renderToStaticMarkup(createElement(Editor, {
    title: 'Hours', description: 'Review the change',
  }, createElement(Windows, { election, sites: [], today: '2098-10-22' })))
  for (const field of ['electionId', 'locationId', 'from', 'through', 'skipWeekends', 'holidays', 'windowStart', 'windowEnd', 'windowPrimary', 'windowBackup'])
    expect(html).toContain(`name="${field}"`)
  expect(html).toContain('Preview changes')
  expect(html).not.toContain('name="receipt"')
})
