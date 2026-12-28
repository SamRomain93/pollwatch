import type { Metadata } from 'next'
import Link from 'next/link'

import { Alert, ButtonLink, Card, CoverageBadge, PageHeader, PageShell } from '@/components/ui'
import { requireAdmin } from '@/lib/auth/dal'
import { scopeIsEmpty } from '@/lib/queries/scope'
import { adminTotals, listCoverage } from '@/lib/queries/admin'
import { FIELD_LABEL, recentRejections } from '@/lib/forms/rejections'
import { listAtRisk, listSuppressedAdmins } from '@/lib/notify/suppression'
import { formatPhone } from '@/lib/validation'

export const metadata: Metadata = { title: 'Admin' }

export default async function AdminPage(props: PageProps<'/admin'>) {
  const justReset = (await props.searchParams).reset === '1'
  const { role, scope } = await requireAdmin()
  const [totals, coverage, atRisk, blockedAdmins] = await Promise.all([
    adminTotals(scope),
    listCoverage(scope),
    // Scoped like everything else: this row carries a name and a mobile number.
    listAtRisk(scope),
    // Not scoped, and deliberately so — an organiser who can no longer be
    // emailed is everybody's problem, and the person it affects is exactly the
    // one who will not be told about it by email.
    role === 'captain' ? Promise.resolve([]) : listSuppressedAdmins(),
  ])

  // People who tried to register and could not finish. Until this was recorded,
  // the only way a too-strict rule surfaced was a volunteer writing in — and
  // most do not.
  const rejections = await recentRejections(7)

  // Same reason as the totals: a location in a closed election cannot be
  // staffed, so listing it as a gap sends someone to a page with no controls.
  const gaps = coverage
    .filter((row) => row.signupsOpen && row.filledSlots < row.totalSlots)
    .sort((a, b) => a.filledSlots / a.totalSlots - b.filledSlots / b.totalSlots)
    .slice(0, 8)

  return (
    <PageShell>
      {role === 'owner' && <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface-muted p-4">
        <span className="font-medium">Configure your organization</span>
        <div className="flex flex-wrap gap-2">
          <ButtonLink href="/admin/health">Setup checklist</ButtonLink>
          <ButtonLink href="/admin/policy" variant="secondary">Registration & privacy</ButtonLink>
          <ButtonLink href="/admin/setup" variant="secondary">Set up an election</ButtonLink>
          <ButtonLink href="/admin/schedule" variant="secondary">Schedules & sites</ButtonLink>
        </div>
      </div>}
      {rejections.total >= 3 && (
        <Alert tone="warning" title={`${rejections.total} people could not get a form through this week`}>
          <p>
            Most often on{' '}
            {rejections.byField
              .slice(0, 3)
              .map((f) => `${FIELD_LABEL[f.field] ?? f.field} (${f.count})`)
              .join(', ')}
            . One field well ahead of the others usually means the rule is too strict rather than
            that people are careless — that is what happened with the date of birth.
          </p>
          <p className="mt-2 text-sm">
            Only field names are recorded, never what anyone typed.
          </p>
        </Alert>
      )}

      {blockedAdmins.length > 0 && (
        <Alert tone="error" title="An organiser can no longer be emailed">
          <p>
            Mail to {blockedAdmins.map((a) => `${a.username} (${a.email})`).join(', ')} is marked
            undeliverable. They are getting no activity alerts and no shift reminders, and they will
            not be told by email — which is the whole problem. Use a different address for their
            account, or call them.
          </p>
        </Alert>
      )}

      <PageHeader
        title="Overview"
        lede={
          role === 'captain'
            ? 'Numbers below cover only the locations assigned to you.'
            : 'Volunteer registrations and shift coverage across the county.'
        }
        actions={
          <>
            <ButtonLink href="/admin/export/volunteers" variant="secondary" prefetch={false}>
              Volunteers (Excel)
            </ButtonLink>
            <ButtonLink href="/admin/export/assignments" variant="secondary" prefetch={false}>
              Shift sign-ups (Excel)
            </ButtonLink>
            <ButtonLink href="/admin/export/volunteers?format=csv" variant="ghost" prefetch={false}>
              Volunteers CSV
            </ButtonLink>
            <ButtonLink href="/admin/export/assignments?format=csv" variant="ghost" prefetch={false}>
              Shift sign-ups CSV
            </ButtonLink>
          </>
        }
      />

      {justReset && (
        <div className="mb-8">
          <Alert tone="success" title="Password set">
            You are signed in. Any other device signed in to this account has been signed out.
          </Alert>
        </div>
      )}

      {atRisk.length > 0 && (
        <div className="mb-8">
          <Alert
            tone="error"
            title={`${atRisk.length} volunteer${atRisk.length === 1 ? '' : 's'} cannot receive email — call them`}
          >
            <p>
              These volunteers hold upcoming shifts, but their address is marked undeliverable.
              They will get no reminder and no warning.
            </p>
            <ul className="mt-3 space-y-1">
              {atRisk.map((v) => (
                <li key={v.id} className="tabular-nums">
                  <strong>
                    {v.firstName} {v.lastName}
                  </strong>{' '}
                  — {v.cellPhone ? <a href={`tel:${v.cellPhone}`} className="underline underline-offset-4">
                    {formatPhone(v.cellPhone)}
                  </a> : <span>No phone provided</span>}{' '}
                  · {v.shifts} upcoming {v.shifts === 1 ? 'shift' : 'shifts'}
                </li>
              ))}
            </ul>
          </Alert>
        </div>
      )}

      {scopeIsEmpty(scope) && (
        <div className="mb-8">
          <Alert tone="warning" title="No locations assigned to you yet">
            Your account is a city captain but has no cities or precincts assigned, so there is
            nothing to show. Ask an administrator to scope your account.
          </Alert>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Registered volunteers" value={totals.volunteers} />
        <Stat label="Active volunteer accounts" value={totals.activeAccounts} />
        <Stat label="Shift slots" value={totals.totalSlots} />
        <Stat
          label="Slots filled"
          value={totals.filledSlots}
          sub={
            totals.totalSlots > 0
              ? `${Math.round((totals.filledSlots / totals.totalSlots) * 100)}% covered`
              : undefined
          }
        />
      </div>

      {gaps.length > 0 && (
        <section className="mt-12">
          <div className="mb-3 flex items-baseline justify-between gap-4">
            <h2 className="text-lg font-semibold tracking-tight">Thinnest coverage</h2>
            <Link
              href="/admin/coverage"
              className="text-sm text-accent underline underline-offset-4"
            >
              See all locations
            </Link>
          </div>

          <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line">
            {gaps.map((row) => (
              <li
                key={row.locationId}
                className="flex items-center justify-between gap-4 bg-surface px-5 py-4"
              >
                <div className="min-w-0">
                  <p className="truncate font-medium">{row.locationName}</p>
                  <p className="mt-0.5 text-sm text-muted">
                    {row.city} ·{' '}
                    {row.kind === 'early_voting' ? 'Early voting' : 'Election Day'}
                    {row.precincts.length > 0 && ` · Precincts ${row.precincts.join(', ')}`}
                  </p>
                </div>
                <CoverageBadge filled={row.filledSlots} total={row.totalSlots} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </PageShell>
  )
}

function Stat({ label, value, sub }: { label: string; value: number; sub?: string }) {
  return (
    <Card>
      <p className="text-xs font-medium uppercase tracking-widest text-subtle">{label}</p>
      <p className="mt-2 text-3xl font-semibold tabular-nums">{value.toLocaleString()}</p>
      {sub && <p className="mt-1 text-sm text-muted">{sub}</p>}
    </Card>
  )
}