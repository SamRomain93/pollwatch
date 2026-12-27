import { getAdminContext } from '@/lib/auth/dal'
import { type AdminVolunteerRow, listVolunteers } from '@/lib/queries/admin'
import { type ExportColumn, exportResponse } from '@/lib/spreadsheet'
import { calendarDate, formatUsDate } from '@/lib/time'
import { formatPhone } from '@/lib/validation'

const yesNo = (value: boolean) => (value ? 'yes' : 'no')

/**
 * Column order matches the registration form: name, date of birth, address,
 * cell phone, email, precinct. Passwords are never included — only one-way
 * hashes exist, so there is nothing to export.
 */
const columns: ExportColumn<AdminVolunteerRow>[] = [
  { header: 'First Name', csv: (v) => v.firstName },
  { header: 'Last Name', csv: (v) => v.lastName },
  {
    header: 'Date of Birth',
    csv: (v) => (v.birthdate ? formatUsDate(v.birthdate) : ''),
    xlsx: (v) => v.birthdate ? calendarDate(v.birthdate) : null,
    numFmt: 'mm/dd/yyyy',
    width: 14,
  },
  { header: 'Street Address', csv: (v) => v.street },
  { header: 'Apartment', csv: (v) => v.apartment ?? '' },
  { header: 'City', csv: (v) => v.city },
  { header: 'State', csv: (v) => v.state },
  // Kept as text so a ZIP code never loses a leading zero.
  { header: 'Postal Code', csv: (v) => v.postalCode, width: 12 },
  { header: 'Cell Phone', csv: (v) => (v.cellPhone ? formatPhone(v.cellPhone) : ''), width: 16 },
  { header: 'Email Address', csv: (v) => v.email },
  { header: 'Precinct', csv: (v) => v.precinct ?? '' },
  { header: 'Confirmed Local Voter', csv: (v) => yesNo(v.confirmedResidentVoter) },
  { header: 'Confirmed Eligibility', csv: (v) => yesNo(v.confirmedEligibility) },
  {
    header: 'Poll Watched Before',
    csv: (v) => (v.servedBefore === null ? '' : yesNo(v.servedBefore)),
  },
  { header: 'Prior Experience', csv: (v) => v.priorExperience ?? '' },
  { header: 'City Manager', csv: (v) => yesNo(v.cityManager) },
  { header: 'Multi-Polling Place Manager', csv: (v) => yesNo(v.multiPollingPlaceManager) },
  { header: 'Username', csv: (v) => v.username ?? '' },
  { header: 'Account Status', csv: (v) => v.accountStatus },
  { header: 'Email Deliverable', csv: (v) => (v.emailSuppressed ? 'NO — call them' : 'yes') },
  { header: 'Shifts Claimed', csv: (v) => v.shiftCount },
  { header: 'Elections Served', csv: (v) => v.electionsServed },
  { header: 'Most Recent Election', csv: (v) => v.lastElection ?? '' },
  {
    header: 'Registered',
    csv: (v) => v.registeredAt.toISOString().slice(0, 10),
    xlsx: (v) => calendarDate(v.registeredAt.toISOString().slice(0, 10)),
    numFmt: 'mm/dd/yyyy',
    width: 12,
  },
]

/** Volunteer roster. Excel workbook by default; `?format=csv` for CSV. */
export async function GET(request: Request) {
  const context = await getAdminContext()
  if (!context) return new Response('Forbidden', { status: 403 })

  const volunteers = await listVolunteers(context.scope)

  return exportResponse(request, {
    filenameBase: 'pollwatcher-volunteers',
    sheetName: 'Volunteers',
    columns,
    rows: volunteers,
  })
}