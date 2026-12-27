import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { Alert, Button, ButtonLink, Card, INPUT_CLASS, PageHeader, PageShell } from '@/components/ui'
import { countyCrewAccess } from '@/lib/crew/access'
import { HistoryView, attendanceLabels } from '@/lib/crew/history-view'
import { CSV_HEADER } from '@/lib/crew/imports'
import { invitationReceipt } from '@/lib/crew/invite-permission'
import { crewAttendance, crewElections, crewHistory, crewPerson, crewRoster, idSchema, PAGE_SIZE } from '@/lib/crew/store'
import { INITIAL_CYCLE, inviteEligibility, qualificationActions, qualificationChange, registrationComplete } from '@/lib/crew/workflow'
import { getPolicy } from '@/lib/policy'
import { permitsCollection } from '@/lib/policy/model'
import { easternDateKey, formatElectionDate, formatShiftRange } from '@/lib/time'
import { inviteSelected, setAttendance, setQualification } from './actions'
import { CrewForm, ImportCsv } from './forms'

export const metadata: Metadata = { title: 'Crew management' }
export const dynamic = 'force-dynamic'

const ordinal = (value?: string) => /^\d{1,5}$/.test(value ?? '') ? Math.max(1, Number(value)) : 1
const qualifyLabels = { train: 'Record training', approve: 'Approve for election', decline: 'Decline', issue: 'Mark credentials issued', revoke: 'Revoke credentials', reset: 'Return to review' }
const inviteLabels = { 'missing-consent': 'No invitation opt-in', suppressed: 'Email suppressed', 'already-invited': 'Invite already attempted',
  'inactive-account': 'Inactive account', 'activation-pending': 'Activation link outstanding', activate: 'Invite: new login', 'sign-in': 'Invite: existing login' }

export default async function CrewPage({ searchParams }: PageProps<'/admin/crew'>) {
  if (!(await countyCrewAccess())) redirect('/admin')
  const search = await searchParams
  const get = (key: string) => {
    const value = search[key]
    return typeof value === 'string' ? value : undefined
  }
  const now = new Date()
  const today = easternDateKey(now)
  const [elections, policy] = await Promise.all([crewElections(), getPolicy()])
  const writes = permitsCollection(policy)
  const selected = elections.find(e => e.id === get('election')) ?? [...elections].reverse().find(e => e.isActive && e.date >= today) ?? elections[0]
  const query = (get('q') ?? '').trim().slice(0, 120)
  const rosterPage = ordinal(get('roster'))
  const attendancePage = ordinal(get('attendance'))
  const historyPage = ordinal(get('history'))
  const personId = idSchema.safeParse(get('person'))
  const [roster, attendance, detail, history] = await Promise.all([
    crewRoster(selected?.id, query, rosterPage), selected ? crewAttendance(selected.id, attendancePage) : null,
    personId.success ? crewPerson(personId.data) : null, personId.success ? crewHistory(personId.data, historyPage) : null,
  ])
  const href = (values: Record<string, string>, anchor: string) => {
    const p = new URLSearchParams({ ...(selected ? { election: selected.id } : {}), ...(query ? { q: query } : {}),
      ...(personId.success ? { person: personId.data } : {}), roster: String(rosterPage), attendance: String(attendancePage), history: String(historyPage), ...values })
    return `/admin/crew?${p.toString()}#${anchor}`
  }
  const paging = (key: 'roster' | 'attendance' | 'history', page: number, total: number) => <nav className="flex flex-wrap gap-2" aria-label={`${key} pages`}>
    {page > 1 && <ButtonLink variant="secondary" href={href({ [key]: String(page - 1) }, key)}>Previous</ButtonLink>}
    {page * PAGE_SIZE < total && <ButtonLink variant="secondary" href={href({ [key]: String(page + 1) }, key)}>Next</ButtonLink>}
  </nav>
  const canInvite = Boolean(selected?.isActive && selected.date >= today && writes)
  const cycle = detail?.cycles.find(x => x.election.id === selected?.id) ?? INITIAL_CYCLE
  return <PageShell>
    <PageHeader title="Crew management" lede="Review volunteer qualification, contact only opted-in recipients, and account for shifts across elections." />
    <div className="space-y-6">
      {!writes && <Alert tone="warning">Collection is closed. You can view records, but changes and invitations are unavailable.</Alert>}
      <nav aria-label="Crew sections" className="flex flex-wrap gap-2">
        <ButtonLink variant="secondary" href="#roster">Roster and invites</ButtonLink>
        {detail && <ButtonLink variant="secondary" href="#history">Volunteer history</ButtonLink>}
        <ButtonLink variant="secondary" href="#attendance">Attendance</ButtonLink>
        <ButtonLink variant="secondary" href="#import">Import contacts</ButtonLink>
      </nav>
      <Card>
        <form className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto]" action="/admin/crew">
          <label className="block font-medium">Election
            <select className={INPUT_CLASS} name="election" defaultValue={selected?.id ?? ''}>
              {!selected && <option value="">No elections configured</option>}
              {elections.map(e => <option key={e.id} value={e.id}>{e.name} · {e.date}{!e.isActive ? ' (archived)' : ''}</option>)}
            </select>
          </label>
          <label className="block font-medium">Find volunteer
            <input className={INPUT_CLASS} name="q" defaultValue={query} maxLength={120} type="search" placeholder="Name or email" />
          </label>
          {personId.success && <input type="hidden" name="person" value={personId.data} />}
          <Button type="submit" variant="secondary">Apply filters</Button>
        </form>
      </Card>
      <section id="roster" className="scroll-mt-4"><Card className="space-y-4">
        <h2 className="text-xl font-semibold">Roster and email invitations ({roster.total})</h2>
        <p className="text-muted">Select up to 25 separately opted-in contacts on this page. Invites do not register, designate, or place a volunteer.</p>
        {!canInvite && <p className="text-muted">Invitation sending requires an active, upcoming election and open collection.</p>}
        {roster.rows.length ? <CrewForm action={inviteSelected}>
          <input type="hidden" name="electionId" value={selected?.id ?? ''} />
          <ul className="divide-y divide-line rounded-lg border border-line">
            {roster.rows.map(person => {
              const status = inviteEligibility({ ...invitationReceipt(person), emailSuppressedAt: person.emailSuppressedAt,
                existingAccount: Boolean(person.userId), accountActive: person.accountActive, pendingActivation: person.pendingActivation,
                invitedAt: person.cycle?.invitedAt ?? null })
              const ineligible = person.cycle?.approval === 'declined' || person.cycle?.credential === 'revoked'
              const canSelect = canInvite && !ineligible && (status === 'activate' || status === 'sign-in')
              return <li key={person.id} className="flex flex-wrap items-center justify-between gap-2 p-3 [overflow-wrap:anywhere]">
                <label className="flex min-h-11 min-w-0 flex-1 items-center gap-3">
                  <input type="checkbox" name="volunteerIds" value={person.id} disabled={!canSelect} className="size-5 shrink-0" />
                  <span><strong>{person.firstName} {person.lastName}</strong><br />{person.email}<br />
                    <span className="text-muted">{ineligible ? 'Declined or revoked for this election' : inviteLabels[status]} · {person.cycle?.approval ?? 'pending'}</span>
                  </span>
                </label>
                <ButtonLink variant="secondary" href={href({ person: person.id, history: '1' }, 'history')}>Review<span className="sr-only"> {person.firstName} {person.lastName}</span></ButtonLink>
              </li>
            })}
          </ul>
          {canInvite && <>
            <label className="flex min-h-11 items-center gap-3">
              <input type="checkbox" name="attested" required className="size-5 shrink-0" />
              <span>Send election invitations now to the contacts I selected.</span>
            </label>
            <Button type="submit">Send selected invitations</Button>
          </>}
        </CrewForm> : <p className="text-muted">No volunteers on this page.</p>}
        {paging('roster', rosterPage, roster.total)}
      </Card></section>
      {personId.success && !detail && <Alert tone="warning">The selected volunteer no longer exists.</Alert>}
      {detail && history && <section id="history" className="scroll-mt-4"><Card className="space-y-5">
        <h2 className="text-xl font-semibold">{detail.person.firstName} {detail.person.lastName} · election history</h2>
        <p>{registrationComplete(detail.person) && detail.person.accountActive && detail.person.emailConfirmedAt
          ? 'Registered with an active, verified login.' : 'Awaiting completed registration or an active, verified login.'}</p>
        {selected && <div className="space-y-3 rounded-lg border border-line p-4">
          <h3 className="font-semibold">{selected.name} · qualification</h3>
          <p>Training: {cycle.trainedAt ? formatElectionDate(cycle.trainedAt) : 'not recorded'} · Approval: {cycle.approval} · Credentials: {cycle.credential}</p>
          <p className="text-muted">Record verified training and credentials issued by the organizer or elections office. These controls do not create a credential.</p>
          {writes && <CrewForm action={setQualification}>
            <input type="hidden" name="electionId" value={selected.id} />
            <input type="hidden" name="volunteerId" value={detail.person.id} />
            <div className="flex flex-wrap gap-2">
              {qualificationActions.filter(op => qualificationChange(cycle, detail.person, op, now)).map(op =>
                <Button key={op} name="operation" value={op} type="submit" variant={op === 'revoke' || op === 'decline' ? 'danger' : 'secondary'}>{qualifyLabels[op]}</Button>)}
            </div>
          </CrewForm>}
        </div>}
        {!!detail.cycles.length && <details>
          <summary className="min-h-11 cursor-pointer font-semibold">All election qualification and availability records</summary>
          <ul className="divide-y divide-line rounded-lg border border-line">
            {detail.cycles.map(c => <li key={c.election.id} className="p-3">
              <strong>{c.election.name} · {c.election.date}</strong>
              <p>Training: {c.trainedAt ? formatElectionDate(c.trainedAt) : 'not recorded'} · Approval: {c.approval} · Credentials: {c.credential}</p>
              <p>Invitation: {c.invitedAt ? `attempted ${formatElectionDate(c.invitedAt)}` : 'not attempted'}</p>
              <p className="text-muted">{c.availability.length ? c.availability.map(w => `${w.date} ${w.start}–${w.end}`).join('; ') : 'No availability recorded.'}</p>
            </li>)}
          </ul>
        </details>}
        <HistoryView history={history} />
        {paging('history', historyPage, Math.max(history.total, history.releaseTotal))}
      </Card></section>}
      <section id="attendance" className="scroll-mt-4"><Card className="space-y-4">
        <h2 className="text-xl font-semibold">Attendance{selected ? ` · ${selected.name} (${attendance?.total ?? 0})` : ''}</h2>
        <p className="text-muted">Check in or mark a no-show once the shift starts. A no-show releases capacity and checks for promotions. Reopening cannot displace someone who filled the seat.</p>
        {attendance?.rows.length ? <ul className="divide-y divide-line rounded-lg border border-line">
          {attendance.rows.map(row => <li className="space-y-2 p-3" key={row.id}>
            <ButtonLink className="-ml-4" variant="ghost" href={href({ person: row.volunteerId, history: '1' }, 'history')}>{row.firstName} {row.lastName}</ButtonLink>
            <p>{row.location} · {formatElectionDate(row.start)} · {formatShiftRange(row.start, row.end)} · {row.slot}</p>
            <p className="font-semibold">{attendanceLabels[row.attendance]}</p>
            {writes && (row.attendance !== 'pending' || row.start <= now) && <CrewForm action={setAttendance}>
              <input type="hidden" name="assignmentId" value={row.id} />
              <input type="hidden" name="electionId" value={row.electionId} />
              <div className="flex flex-wrap gap-2">
                {row.attendance === 'pending' ? <>
                  <Button type="submit" name="operation" value="checked_in" variant="secondary">Check in</Button>
                  <Button type="submit" name="operation" value="no_show" variant="danger">Mark no-show</Button>
                </> : <>
                  <Button type="submit" name="operation" value="reopen" variant="secondary">Reopen attendance</Button>
                  {row.attendance === 'no_show' && <Button type="submit" name="operation" value="retry-fill" variant="secondary">Retry vacancy fill</Button>}
                </>}
              </div>
            </CrewForm>}
          </li>)}
        </ul> : <p className="text-muted">No assignments on this page.</p>}
        {paging('attendance', attendancePage, attendance?.total ?? 0)}
      </Card></section>
      <section id="import" className="scroll-mt-4"><Card className="space-y-4">
        <h2 className="text-xl font-semibold">Import consented contacts</h2>
        <p>Use a UTF-8 CSV with this header (up to 100 contacts):</p>
        <code className="block rounded bg-surface-muted p-2 [overflow-wrap:anywhere]">{CSV_HEADER}</code>
        <p className="text-muted">Use the original consent timestamp with a UTC offset (for example 2026-09-01T13:30:00Z) and the exact invitation consent wording. Preview first. Duplicates and existing volunteer or user emails are skipped without changes.</p>
        {writes && policy && <ImportCsv key={policy.revision} policyRevision={policy.revision} />}
      </Card></section>
    </div>
  </PageShell>
}
