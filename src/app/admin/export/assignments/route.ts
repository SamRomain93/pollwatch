import { getAdminContext } from '@/lib/auth/dal'
import { SLOT_LABEL } from '@/lib/config'
import { type AssignmentRow, listAssignments } from '@/lib/queries/admin'
import { type ExportColumn, exportResponse } from '@/lib/spreadsheet'
import { easternWallClock, formatElectionDate, formatElectionTime } from '@/lib/time'
import { formatPhone } from '@/lib/validation'

const columns: ExportColumn<AssignmentRow>[] = [
  { header: 'Attendance', csv: (a) => a.attendance },
  { header: 'Election', csv: (a) => a.electionName },
  {
    header: 'Date',
    csv: (a) => formatElectionDate(a.startsAt),
    xlsx: (a) => easternWallClock(a.startsAt),
    numFmt: 'dddd, mmmm d, yyyy',
    width: 30,
  },
  {
    header: 'Start',
    csv: (a) => formatElectionTime(a.startsAt),
    xlsx: (a) => easternWallClock(a.startsAt),
    numFmt: 'h:mm AM/PM',
    width: 11,
  },
  {
    header: 'End',
    csv: (a) => formatElectionTime(a.endsAt),
    xlsx: (a) => easternWallClock(a.endsAt),
    numFmt: 'h:mm AM/PM',
    width: 11,
  },
  {
    header: 'Shift Type',
    csv: (a) => (a.locationKind === 'early_voting' ? 'Early Voting' : 'Election Day'),
  },
  { header: 'Location', csv: (a) => a.locationName },
  { header: 'City', csv: (a) => a.city },
  { header: 'Location Precincts', csv: (a) => a.precincts },
  { header: 'Role', csv: (a) => SLOT_LABEL[a.slot as keyof typeof SLOT_LABEL] ?? a.slot },
  { header: 'First Name', csv: (a) => a.firstName },
  { header: 'Last Name', csv: (a) => a.lastName },
  { header: 'Cell Phone', csv: (a) => (a.cellPhone ? formatPhone(a.cellPhone) : ''), width: 16 },
  { header: 'Email Address', csv: (a) => a.email },
  { header: 'Volunteer Precinct', csv: (a) => a.volunteerPrecinct ?? '' },
]

/**
 * Every claimed shift slot, one row per volunteer per shift. Excel workbook by
 * default; `?format=csv` for CSV.
 */
export async function GET(request: Request) {
  const context = await getAdminContext()
  if (!context) return new Response('Forbidden', { status: 403 })

  const assignments = await listAssignments(context.scope)

  return exportResponse(request, {
    filenameBase: 'pollwatcher-shift-signups',
    sheetName: 'Shift sign-ups',
    columns,
    rows: assignments,
  })
}