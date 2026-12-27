import { ELECTION_TZ } from '@/lib/time'
import type { Metadata } from 'next'

import { EmptyState, PageHeader, PageShell } from '@/components/ui'
import { listAudit } from '@/lib/admin/audit'
import { requireCapability } from '@/lib/auth/dal'

export const metadata: Metadata = { title: 'Activity' }

const ACTION_LABEL: Record<string, string> = {
  'shift.assign': 'Assigned a shift',
  'shift.release': 'Removed someone from a shift',
  'volunteer.update': 'Edited a volunteer',
  'volunteer.create': 'Added a volunteer',
  'user.invite': 'Invited someone',
  'user.role': 'Changed a role',
  'user.scope': 'Changed assigned areas',
  'user.active': 'Enabled or disabled an account',
  'user.resendInvite': 'Resent an invite',
  'election.create': 'Created election',
  'election.enrollment': 'Changed sign-ups',
  'content.update': 'Edited site wording',
}

export default async function AdminAuditPage() {
  await requireCapability('audit.read')
  const rows = await listAudit(300)

  return (
    <PageShell>
      <PageHeader
        title="Activity"
        lede="Every change made in the admin area, and every attempt that was refused. Refusals are worth reading: a run of them usually means someone is working outside the area they were given."
      />

      {rows.length === 0 ? (
        <EmptyState title="Nothing recorded yet">
          Actions appear here as soon as anyone changes something.
        </EmptyState>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line">
          {rows.map((row) => (
            <li key={row.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 bg-surface px-5 py-3 text-sm">
              <span className="tabular-nums text-subtle">
                {row.createdAt.toLocaleString('en-US', {
                  timeZone: ELECTION_TZ,
                  month: 'short',
                  day: 'numeric',
                  hour: 'numeric',
                  minute: '2-digit',
                })}
              </span>

              <span className="font-medium">{row.actorUsername}</span>

              <span className={row.outcome === 'denied' ? 'text-danger' : 'text-foreground'}>
                {row.outcome === 'denied' ? 'was refused: ' : ''}
                {ACTION_LABEL[row.action] ?? row.action}
              </span>

              <span className="text-muted">{describe(row.detail)}</span>
            </li>
          ))}
        </ul>
      )}
    </PageShell>
  )
}

function describe(detail: Record<string, unknown>): string {
  const parts: string[] = []
  if (typeof detail.subject === 'string') parts.push(detail.subject)
  if (typeof detail.location === 'string') parts.push(`at ${detail.location}`)
  if (typeof detail.when === 'string') parts.push(`on ${detail.when}`)
  if (typeof detail.to === 'string') parts.push(`→ ${detail.to}`)
  if (Array.isArray(detail.fields) && detail.fields.length > 0) {
    parts.push(`(${detail.fields.join(', ')})`)
  }
  if (typeof detail.reason === 'string') parts.push(`— ${detail.reason}`)
  return parts.join(' ')
}
