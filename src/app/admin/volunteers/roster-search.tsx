'use client'

import Link from 'next/link'
import { useMemo, useState } from 'react'

import { INPUT_CLASS } from '@/components/ui'

type Row = {
  id: string
  firstName: string
  lastName: string
  city: string | null
  precinct: string | null
  cellPhone: string | null
  email: string
  shiftCount: number
}

/**
 * Find one person fast.
 *
 * A captain fixing a wrong phone number on election morning should not be
 * scrolling a long table. Filtering happens in the browser over rows the
 * server already scoped — no new query, and no way for this to widen what was
 * fetched.
 */
export function RosterSearch({ rows, canEdit }: { rows: Row[]; canEdit: boolean }) {
  const [query, setQuery] = useState('')

  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (needle.length < 2) return []
    const digits = needle.replace(/\D/g, '')
    return rows
      .filter((row) => {
        const name = `${row.firstName} ${row.lastName}`.toLowerCase()
        return (
          name.includes(needle) ||
          row.email.toLowerCase().includes(needle) ||
          (row.city ?? '').toLowerCase().includes(needle) ||
          (row.precinct ?? '').toLowerCase().includes(needle) ||
          (digits.length >= 3 && row.cellPhone?.includes(digits))
        )
      })
      .slice(0, 12)
  }, [query, rows])

  return (
    <div className="mb-6">
      <label className="block text-sm">
        <span className="mb-1 block font-medium">Find a volunteer</span>
        <input
          type="search"
          className={INPUT_CLASS}
          placeholder="Name, email, phone, city or precinct"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>

      {query.trim().length >= 2 && (
        <div className="mt-2 overflow-hidden rounded-lg border border-line">
          {matches.length === 0 ? (
            <p className="px-4 py-3 text-sm text-subtle">No volunteer matches that.</p>
          ) : (
            <ul className="divide-y divide-line">
              {matches.map((row) => (
                <li key={row.id} className="flex flex-col gap-3 bg-surface px-4 py-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="font-medium">
                      {row.firstName} {row.lastName}
                    </p>
                    <p className="truncate text-sm text-muted">
                      {row.city}
                      {row.precinct ? ` · precinct ${row.precinct}` : ''} · {row.email}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col gap-2 text-base sm:flex-row sm:items-center sm:text-sm">
                    <span className="text-subtle">
                      {row.shiftCount} shift{row.shiftCount === 1 ? '' : 's'}
                    </span>
                    {canEdit && (
                      <Link
                        href={`/admin/volunteers/${row.id}`}
                        className="inline-flex min-h-11 items-center justify-center rounded-md border border-line-strong px-4 font-medium transition-colors hover:border-accent hover:text-accent"
                      >
                        Edit
                      </Link>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}