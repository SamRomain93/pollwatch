import { getAdminContext } from '@/lib/auth/dal'
import { getPolicy } from '@/lib/policy'
import { designationFile, parseDesignation } from '@/lib/policy/designation'
import { canExportDesignation, designationRows } from '@/lib/policy/designation-data'

const refuse = (message: string, status: number) => new Response(message, { status, headers: { 'cache-control': 'no-store' } })

export async function POST(request: Request) {
  if (!canExportDesignation(await getAdminContext())) return refuse('Forbidden', 403)
  const policy = await getPolicy()
  if (!policy?.reviewed) return refuse('The owner must review the intake policy first.', 409)
  // This HTML form has a small fixed set of controls. Reject non-form data and
  // files before querying assignment data.
  const type = request.headers.get('content-type') ?? ''
  if (!type.startsWith('application/x-www-form-urlencoded')) return refuse('Invalid export request.', 400)
  const body = await request.text()
  if (body.length > 12_000) return refuse('Invalid export request.', 400)
  const form = new FormData()
  for (const [key, value] of new URLSearchParams(body)) form.append(key, value)
  if (form.get('policyRevision') !== policy.revision) return refuse('Policy changed. Reload the designation page.', 409)
  const parsed = parseDesignation(form, policy)
  if (!parsed) return refuse('Choose valid columns with unique positions and labels.', 400)
  try {
    const rows = await designationRows(parsed.electionId, parsed.includeBackups, parsed.columns.map((c) => c.field))
    if (!rows) return refuse('Election not available.', 404)
    const file = await designationFile(parsed.format, parsed.columns, rows)
    // Do not return a sensitive workbook if the rules changed during generation.
    if ((await getPolicy())?.revision !== policy.revision) return refuse('Policy changed. Reload the designation page.', 409)
    return file
  } catch {
    return refuse('Could not create the designation file.', 500)
  }
}
