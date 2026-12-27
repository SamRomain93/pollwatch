import type { Metadata } from 'next'
import { redirect } from 'next/navigation'

import { requireUser } from '@/lib/auth/dal'
import { scopeLabels } from '@/lib/integrations/scopes'
import { list } from '@/lib/integrations/store'

import { revokeKey } from './actions'
import { IssueForm } from './issue-form'

export const metadata: Metadata = { title: 'Integrations' }

export default async function IntegrationsPage() {
  const user = await requireUser('/admin/integrations')
  if (user.role !== 'owner') redirect('/admin')
  const keys = await list(user.userId)

  return (
    <div className="space-y-8">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold">Integrations</h1>
        <p>API keys are optional, read-only, and expire after 90 days. They do not grant access to volunteers or individual assignments.</p>
      </header>
      <section className="space-y-3" aria-labelledby="issue-key">
        <h2 id="issue-key" className="text-lg font-semibold">Issue an API key</h2>
        <IssueForm />
      </section>
      <section className="space-y-3" aria-labelledby="issued-keys">
        <h2 id="issued-keys" className="text-lg font-semibold">Issued keys</h2>
        {keys.length === 0 ? <p>No keys issued.</p> : (
          <ul className="space-y-2">
            {keys.map((key) => (
              <li key={key.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-line-strong p-3">
                <div className="min-w-0 break-words">
                  <p className="font-semibold">{key.label}</p>
                  <p>{key.scopes.map((scope) => scopeLabels[scope]).join(', ')}</p>
                  <p>{key.revokedAt ? 'Revoked' : key.expired ? 'Expired' : `Expires ${key.expiresAt.toISOString().slice(0, 10)} UTC`}</p>
                </div>
                {!key.revokedAt && !key.expired && (
                  <form action={revokeKey}>
                    <input type="hidden" name="id" value={key.id} />
                    <button type="submit" className="rounded border border-line-strong px-3 py-2" aria-label={`Revoke ${key.label}`}>Revoke</button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
