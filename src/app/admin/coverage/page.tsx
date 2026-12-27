import type { Metadata } from 'next'
import Link from 'next/link'

import { ButtonLink, CoverageBadge, EmptyState, PageHeader, PageShell } from '@/components/ui'
import { requireAdmin } from '@/lib/auth/dal'
import { listCoverage } from '@/lib/queries/admin'

export const metadata: Metadata = { title: 'Coverage' }

export default async function AdminCoveragePage() {
  const { scope } = await requireAdmin()
  const rows = await listCoverage(scope)

  // Group by election identifier first: a captain looking at coverage needs to know which
  // election is thin, not just which location.
  const byElection = new Map<string, typeof rows>()
  for (const row of rows) {
    const list = byElection.get(row.electionSlug) ?? []
    list.push(row)
    byElection.set(row.electionSlug, list)
  }

  // Put elections that still accept reservations first.
  const openSlugs = new Set(rows.filter((r) => r.signupsOpen).map((r) => r.electionSlug))
  const electionGroups = [...byElection.entries()].sort(([, a], [, b]) => {
    const aOpen = openSlugs.has(a[0].electionSlug) ? 0 : 1
    const bOpen = openSlugs.has(b[0].electionSlug) ? 0 : 1
    return aOpen - bOpen
  })

  const groups = [
    { kind: 'early_voting' as const, title: 'Early voting' },
    { kind: 'election_day' as const, title: 'Election Day' },
  ]

  return (
    <PageShell>
      <PageHeader
        title="Shift coverage"
        lede="Every location, with how many of its staffing seats are filled. Open a location to see the individual shifts and who is on them."
        actions={
          <>
            <ButtonLink href="/admin/export/assignments" variant="secondary" prefetch={false}>
              Download Excel
            </ButtonLink>
            <ButtonLink href="/admin/export/assignments?format=csv" variant="ghost" prefetch={false}>
              CSV
            </ButtonLink>
          </>
        }
      />

      {rows.length === 0 ? (
        <EmptyState title="No locations in your scope" />
      ) : (
        <div className="space-y-14">
          {electionGroups.map(([electionSlug, electionRows]) => (
            <div key={electionSlug}>
              <h2 className="mb-5 flex flex-wrap items-baseline gap-3 text-xl font-semibold tracking-tight">
                {electionRows[0].electionName}
                {!openSlugs.has(electionRows[0].electionSlug) && (
                  <span className="rounded-full bg-surface-muted px-2.5 py-1 text-xs font-normal text-muted">
                    Sign-ups closed
                  </span>
                )}
              </h2>
              <div className="space-y-10">
                {groups.map((group) => {
                  const items = electionRows.filter((row) => row.kind === group.kind)
                  if (items.length === 0) return null

                  const filled = items.reduce((sum, r) => sum + r.filledSlots, 0)
                  const total = items.reduce((sum, r) => sum + r.totalSlots, 0)
                  const basePath = `/polling-locations/${items[0].electionSlug}/${
                    group.kind === 'early_voting' ? 'early-voting' : 'election-day'
                  }`

                  return (
                    <section key={group.kind}>
                      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
                        <h3 className="text-lg font-semibold tracking-tight">{group.title}</h3>
                        <p className="text-sm text-muted tabular-nums">
                          {filled} of {total} seats filled
                          {total > 0 && ` · ${Math.round((filled / total) * 100)}%`}
                        </p>
                      </div>

                      <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line">
                        {items.map((row) => (
                          <li key={row.locationId}>
                            <Link
                              href={`${basePath}/${row.slug}`}
                              className="flex min-h-14 flex-col gap-2 bg-surface px-4 py-4 transition-colors hover:bg-surface-muted sm:flex-row sm:items-center sm:justify-between sm:px-5"
                            >
                              <div className="min-w-0">
                                <p className="truncate font-medium">{row.locationName}</p>
                                <p className="mt-0.5 text-sm text-muted">
                                  {row.city}
                                  {row.precincts.length > 0 &&
                                    ` · ${row.precincts.length === 1 ? 'Precinct' : 'Precincts'} ${row.precincts.join(', ')}`}
                                </p>
                              </div>
                              <div className="flex shrink-0 items-center justify-between gap-3 sm:justify-end">
                                <span className="text-sm tabular-nums text-subtle">
                                  {row.filledSlots}/{row.totalSlots}
                                </span>
                                <CoverageBadge filled={row.filledSlots} total={row.totalSlots} />
                              </div>
                            </Link>
                          </li>
                        ))}
                      </ul>
                    </section>
                  )
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </PageShell>
  )
}