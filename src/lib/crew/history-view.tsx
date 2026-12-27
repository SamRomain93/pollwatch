import { formatElectionDate, formatElectionTime, formatShiftRange } from '@/lib/time'
import type { crewHistory } from './store'
import type { Attendance } from './workflow'

export const attendanceLabels: Record<Attendance, string> = { pending: 'Pending', checked_in: 'Checked in', no_show: 'No-show' }

export function HistoryView({ history }: { history: Awaited<ReturnType<typeof crewHistory>> }) {
  return <div className="grid gap-6 lg:grid-cols-2">
    <section>
      <h3 className="mb-2 font-semibold">Assignments ({history.total})</h3>
      {history.assignments.length ? <ul className="divide-y divide-line rounded-lg border border-line">
        {history.assignments.map(row => <li key={row.id} className="p-3">
          <strong>{row.election}</strong> · {row.location}
          <p>{formatElectionDate(row.start)} · {formatShiftRange(row.start, row.end)} · {row.slot}</p>
          <p>{attendanceLabels[row.attendance]}{row.attendanceAt && ` · Recorded ${formatElectionDate(row.attendanceAt)} at ${formatElectionTime(row.attendanceAt)}`}</p>
        </li>)}
      </ul> : <p className="text-muted">No assignments on this page.</p>}
    </section>
    <section>
      <h3 className="mb-2 font-semibold">Cancellations ({history.releaseTotal})</h3>
      {history.releases.length ? <ul className="divide-y divide-line rounded-lg border border-line">
        {history.releases.map(row => <li key={row.id} className="p-3">
          <strong>{row.election}</strong> · {row.location ?? 'Removed location'}
          <p>{formatElectionDate(row.start)} · {formatElectionTime(row.start)} · {row.slot}</p>
          <p>Cancelled {formatElectionDate(row.cancelledAt)} at {formatElectionTime(row.cancelledAt)}</p>
        </li>)}
      </ul> : <p className="text-muted">No cancellations on this page.</p>}
    </section>
  </div>
}
