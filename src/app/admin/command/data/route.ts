import { z } from 'zod'
import { assignShift } from '@/app/admin/actions'
import { getAdminContext } from '@/lib/auth/dal'
import { revisionSchema } from '@/lib/shifts/revision'
import { readContact, readDashboard, readMatch, readReports, readSheet } from '@/lib/command/query'
import { ELECTION_TZ, formatElectionDate, formatElectionTime } from '@/lib/time'

export const dynamic = 'force-dynamic'

const headers = { 'Cache-Control': 'private, no-store, max-age=0', Vary: 'Cookie, X-Command-Viewer' }
const uuid = z.uuid()
const readInput = z.discriminatedUnion('view', [
  z.object({ view: z.literal('dashboard'), election: uuid.optional() }),
  z.object({ view: z.literal('match'), election: uuid, shift: uuid }),
  z.object({ view: z.literal('reports') }),
  z.object({ view: z.literal('sheet'), election: uuid, date: z.iso.date().optional() }),
])
const writeInput = z.object({
  electionId: uuid, shiftId: uuid, volunteerId: uuid, revision: revisionSchema,
  slot: z.enum(['primary', 'backup']), action: z.enum(['assign', 'draft']),
}).strict()

const json = (value: object, status = 200) => Response.json(value, { status, headers })
const unavailable = () => json({ message: 'Command data could not be loaded. Try again.' }, 500)

async function access(request: Request) {
  const context = await getAdminContext()
  if (!context) return json({ message: 'Sign in again to continue.' }, 401)
  if (!context.can('users.manage') || context.scope.kind !== 'county' || context.user.userId !== request.headers.get('x-command-viewer')) {
    return json({ message: 'You no longer have access to this command view.' }, 403)
  }
  return null
}

export async function GET(request: Request) {
  try {
    const denied = await access(request)
    if (denied) return denied
    const search = new URL(request.url).searchParams
    const parsed = readInput.safeParse({ view: search.get('view') ?? 'dashboard', election: search.get('election') ?? undefined,
      shift: search.get('shift') ?? undefined, date: search.get('date') ?? undefined })
    if (!parsed.success) return json({ message: 'Invalid command request.' }, 400)
    const params = parsed.data
    let data
    switch (params.view) {
      case 'dashboard': data = await readDashboard(params.election); break
      case 'match': data = await readMatch(params.election, params.shift); break
      case 'sheet': data = await readSheet(params.election, params.date); break
      case 'reports': data = await readReports(); break
    }
    if (data === null) return json({ message: 'This election or shift no longer exists.' }, 404)
    return json({ view: params.view, data })
  } catch {
    return unavailable()
  }
}

export async function POST(request: Request) {
  try {
    if (request.headers.get('origin') !== new URL(request.url).origin) return json({ message: 'Invalid request origin.' }, 403)
    const denied = await access(request)
    if (denied) return denied
    if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') return json({ message: 'Expected JSON.' }, 415)
    const parsed = writeInput.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return json({ message: 'Invalid command action.' }, 400)
    const { electionId, shiftId, volunteerId, slot, action, revision } = parsed.data
    const match = await readMatch(electionId, shiftId)
    const candidate = match?.candidates.find((person) => person.id === volunteerId)
    if (!match || match.revision !== revision || !candidate || (slot === 'primary' ? match.primaryOpen < 1 : match.primary === 0 || match.backupOpen < 1)) {
      return json({ message: 'This person or seat is no longer a match. Refresh the shortlist.' }, 409)
    }
    const changed = await access(request)
    if (changed) return changed
    if (action === 'assign') {
      if (!match.canAssign) return json({ message: 'Assignment is closed. You can still draft an email to coordinate.' }, 409)
      // Reuses the audited action, including its session, scope, election and capacity checks.
      const result = await assignShift({ shiftId, volunteerId, slot, revision, command: true })
      return result.ok ? json({ message: result.message ?? 'Assignment saved.' }) : json({ message: result.message }, 409)
    }
    const email = z.email().safeParse(await readContact(volunteerId))
    if (!email.success) return json({ message: 'No usable email address is on file.' }, 409)
    const start = new Date(match.shift.startsAt), end = new Date(match.shift.endsAt)
    const date = `${formatElectionDate(start)}, ${formatElectionTime(start)} – ${formatElectionDate(end)}, ${formatElectionTime(end)} (${ELECTION_TZ})`
    const body = `Hi ${candidate.name},\r\n\r\nCan you cover a ${slot === 'primary' ? 'poll watcher' : 'backup'} shift at ${match.siteName} on ${date}? Please confirm before reporting. This email is not an assignment.\r\n\r\nThank you.`
    const address = encodeURIComponent(email.data).replace('%40', '@')
    return json({ draft: `mailto:${address}?subject=${encodeURIComponent('Poll watcher coverage request')}&body=${encodeURIComponent(body)}` })
  } catch {
    return json({ message: 'The action could not be confirmed. Refresh coverage before trying again.' }, 500)
  }
}
