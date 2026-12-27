import { ButtonLink, PageHeader, PageShell } from '@/components/ui'
import { requireCapability } from '@/lib/auth/dal'
import { listInterests } from '@/lib/queries/interests'

export default async function InterestsPage() {
  const context = await requireCapability('users.manage')
  const rows = await listInterests(context, 500)
  return (
    <PageShell>
      <PageHeader title="Next-cycle interest list" lede="Interest only — not registered, trained, credentialed, designated or assigned. These email addresses have not been verified. No automatic emails or texts are sent." actions={<ButtonLink href="/admin/export/interests" variant="secondary">Export all interests (CSV)</ButtonLink>} />
      <p className="mb-6 text-base text-muted">County-wide owner/super-admin access only. Review consent and existing email suppression before any future outreach. Do not import these contacts as qualified poll watchers. For a correction/removal request, verify the requester through the organizer’s contact process and have the site administrator update or delete the exact interest record; never change the historical volunteer roster for an interest-list request.</p>
      <p className="mb-4 text-sm text-muted">Showing up to the 500 most recent interests. The CSV includes all saved interests.</p>
      {rows.length === 0 ? <p>No interests saved yet.</p> : <div className="overflow-x-auto"><table className="w-full text-left text-sm">
        <thead><tr><th className="p-3">Name</th><th className="p-3">Email (unverified)</th><th className="p-3">Submitted (UTC)</th><th className="p-3">Consent recorded</th></tr></thead>
        <tbody>{rows.map((row) => <tr key={row.id} className="border-t border-line"><td className="p-3">{row.firstName} {row.lastName}</td><td className="p-3">{row.email}</td><td className="p-3">{row.createdAt.toISOString()}</td><td className="min-w-64 p-3">{row.consentText}</td></tr>)}</tbody>
      </table></div>}
    </PageShell>
  )
}
