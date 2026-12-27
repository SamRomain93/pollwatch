import Link from 'next/link'

import type { AdminVolunteerRow } from '@/lib/queries/admin'
import { formatUsDate } from '@/lib/time'
import { formatPhone } from '@/lib/validation'

/**
 * The roster is eighteen columns wide. On a phone that becomes a sideways
 * scroll, which is unusable one-handed at a polling place. Below the `lg`
 * breakpoint each person is a card; the table stays for a desktop window.
 */
export function VolunteerRoster({
  rows,
  canEdit,
}: {
  rows: AdminVolunteerRow[]
  canEdit: boolean
}) {
  return (
    <>
      <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line lg:hidden">
        {rows.map((row) => (
          <li key={row.id} className="bg-surface px-4 py-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <h2 className="text-lg font-semibold leading-snug">
                {canEdit ? (
                  <Link
                    href={`/admin/volunteers/${row.id}`}
                    className="underline decoration-line underline-offset-4 hover:decoration-accent"
                  >
                    {row.lastName}, {row.firstName}
                  </Link>
                ) : (
                  <>
                    {row.lastName}, {row.firstName}
                  </>
                )}
              </h2>
              <div className="flex flex-wrap gap-2">
                <StatusPill
                  ok={row.confirmedEligibility}
                  yes="Eligible"
                  no="Not confirmed"
                />
                <StatusPill
                  ok={row.accountStatus === 'active'}
                  yes={row.accountStatus}
                  no={row.accountStatus}
                />
              </div>
            </div>

            <div className="mt-3 flex flex-col gap-2">
              {row.cellPhone ? <a
                href={`tel:${row.cellPhone}`}
                className="inline-flex min-h-12 items-center justify-center rounded-md border border-line-strong bg-surface px-3 text-base font-semibold"
              >
                Call {formatPhone(row.cellPhone)}
              </a> : <span>No phone provided</span>}
              <a
                href={`mailto:${row.email}`}
                className="inline-flex min-h-12 items-center justify-center break-all rounded-md border border-line-strong px-3 text-base"
              >
                {row.email}
              </a>
            </div>

            <dl className="mt-4 grid grid-cols-2 gap-x-3 gap-y-3 text-sm">
              <Fact label="City" value={row.city ?? ''} />
              <Fact label="Precinct" value={row.precinct ?? '—'} />
              <Fact label="Date of birth" value={(row.birthdate ? formatUsDate(row.birthdate) : '')} />
              <Fact label="ZIP" value={row.postalCode ?? ''} />
              <Fact label="Shifts" value={String(row.shiftCount)} />
              <Fact label="Elections" value={String(row.electionsServed)} />
              <Fact label="Most recent" value={row.lastElection ?? '—'} />
              <Fact label="Username" value={row.username ?? '—'} />
              <Fact
                label="Address"
                value={[row.street, row.apartment, row.state].filter(Boolean).join(', ')}
                wide
              />
              <Fact
                label="Experience"
                value={
                  row.servedBefore === null
                    ? '—'
                    : row.servedBefore
                      ? (row.priorExperience ?? 'yes')
                      : 'first time'
                }
                wide
              />
              <Fact
                label="Recruiting"
                value={
                  [row.cityManager ? 'City Manager' : null, row.multiPollingPlaceManager ? 'Multi-polling' : null]
                    .filter(Boolean)
                    .join(', ') || '—'
                }
                wide
              />
            </dl>
          </li>
        ))}
      </ul>

      <div className="hidden overflow-x-auto rounded-xl border border-line lg:block">
        <table className="w-full min-w-[64rem] border-collapse text-sm">
          <thead>
            <tr className="border-b border-line bg-surface-muted text-left">
              {[
                'Last name',
                'First name',
                'Date of birth',
                'Address',
                'City',
                'State',
                'ZIP',
                'Cell phone',
                'Email',
                'Precinct',
                'Eligible',
                'Experience',
                'Recruiting',
                'Username',
                'Account',
                'Shifts',
                'Elections',
                'Most recent',
              ].map((header) => (
                <th
                  key={header}
                  scope="col"
                  className="whitespace-nowrap px-4 py-3 text-xs font-semibold uppercase tracking-wider text-subtle"
                >
                  {header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((row) => (
              <tr key={row.id} className="bg-surface align-top">
                <td className="whitespace-nowrap px-4 py-3 font-medium">
                  {canEdit ? (
                    <Link
                      href={`/admin/volunteers/${row.id}`}
                      className="underline decoration-line underline-offset-4 hover:decoration-accent"
                    >
                      {row.lastName}
                    </Link>
                  ) : (
                    row.lastName
                  )}
                </td>
                <td className="whitespace-nowrap px-4 py-3">{row.firstName}</td>
                <td className="whitespace-nowrap px-4 py-3 tabular-nums text-muted">
                  {(row.birthdate ? formatUsDate(row.birthdate) : '')}
                </td>
                <td className="px-4 py-3 text-muted">
                  {row.street}
                  {row.apartment ? `, ${row.apartment}` : ''}
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-muted">{row.city}</td>
                <td className="px-4 py-3 text-muted">{row.state}</td>
                <td className="whitespace-nowrap px-4 py-3 tabular-nums text-muted">{row.postalCode}</td>
                <td className="whitespace-nowrap px-4 py-3 tabular-nums text-muted">
                  {row.cellPhone ? <a href={`tel:${row.cellPhone}`} className="hover:text-foreground">
                    {formatPhone(row.cellPhone)}
                  </a> : <span>No phone provided</span>}
                </td>
                <td className="px-4 py-3 text-muted">
                  <a href={`mailto:${row.email}`} className="break-all hover:text-foreground">
                    {row.email}
                  </a>
                </td>
                <td className="whitespace-nowrap px-4 py-3 tabular-nums text-muted">{row.precinct ?? '—'}</td>
                <td className="whitespace-nowrap px-4 py-3">
                  {row.confirmedEligibility ? (
                    <span className="rounded-full border border-open/40 bg-open-soft px-2 py-0.5 text-xs text-open">
                      confirmed
                    </span>
                  ) : (
                    <span className="rounded-full border border-partial/40 bg-partial-soft px-2 py-0.5 text-xs text-partial">
                      not confirmed
                    </span>
                  )}
                </td>
                <td className="px-4 py-3 text-muted">
                  {row.servedBefore === null
                    ? '—'
                    : row.servedBefore
                      ? (row.priorExperience ?? 'yes')
                      : 'first time'}
                </td>
                <td className="px-4 py-3 text-muted">
                  {[row.cityManager ? 'City Manager' : null, row.multiPollingPlaceManager ? 'Multi-polling' : null]
                    .filter(Boolean)
                    .join(', ') || '—'}
                </td>
                <td className="whitespace-nowrap px-4 py-3 font-mono text-xs text-muted">{row.username ?? '—'}</td>
                <td className="whitespace-nowrap px-4 py-3">
                  <span
                    className={`rounded-full border px-2 py-0.5 text-xs ${
                      row.accountStatus === 'active'
                        ? 'border-open/40 bg-open-soft text-open'
                        : 'border-partial/40 bg-partial-soft text-partial'
                    }`}
                  >
                    {row.accountStatus}
                  </span>
                </td>
                <td className="px-4 py-3 text-center tabular-nums">{row.shiftCount}</td>
                <td className="px-4 py-3 text-center tabular-nums">{row.electionsServed}</td>
                <td className="whitespace-nowrap px-4 py-3 text-muted">{row.lastElection ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}

function Fact({ label, value, wide }: { label: string; value: string; wide?: boolean }) {
  return (
    <div className={wide ? 'col-span-2' : undefined}>
      <dt className="text-sm font-medium text-subtle">{label}</dt>
      <dd className="mt-0.5 text-base text-foreground">{value}</dd>
    </div>
  )
}

function StatusPill({ ok, yes, no }: { ok: boolean; yes: string; no: string }) {
  return (
    <span
      className={`rounded-full border px-2.5 py-1 text-sm font-medium ${
        ok ? 'border-open/40 bg-open-soft text-open' : 'border-partial/40 bg-partial-soft text-partial'
      }`}
    >
      {ok ? yes : no}
    </span>
  )
}