import { getAdminContext } from '@/lib/auth/dal'
import { listInterests } from '@/lib/queries/interests'
import { csvResponse, toCsv } from '@/lib/csv'

export async function GET() {
  const context = await getAdminContext()
  if (!context) return new Response('Unauthorized', { status: 401 })
  // Interests have no precinct/city scope. County-level access only.
  if (!context.can('users.manage')) return new Response('Forbidden', { status: 403 })
  const rows = await listInterests(context)
  return csvResponse('pollwatcher-interests.csv', toCsv(
    ['First Name', 'Last Name', 'Email', 'Submitted UTC', 'Consent', 'Mailbox Status'],
    rows.map((r) => [r.firstName, r.lastName, r.email, r.createdAt.toISOString(), r.consentText, 'unverified']),
  ))
}
