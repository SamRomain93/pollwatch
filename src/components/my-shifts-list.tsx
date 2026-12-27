'use client'

import Link from 'next/link'
import { useState, useTransition } from 'react'

import { releaseSlot } from '@/app/polling-locations/actions'
import { Alert } from '@/components/ui'
import { SLOT_LABEL } from '@/lib/config'
import type { MyShift } from '@/lib/queries/locations'
import { formatElectionDate, formatShiftRange } from '@/lib/time'

export function MyShiftsList({
  shifts,
  cancellable,
}: {
  shifts: MyShift[]
  cancellable: boolean
}) {
  const [pending, startTransition] = useTransition()
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [cancelled, setCancelled] = useState(false)
  const [confirming, setConfirming] = useState<string | null>(null)

  function cancel(assignmentId: string) {
    setBusy(assignmentId)
    setError(null)
    startTransition(async () => {
      const result = await releaseSlot(assignmentId)
      setBusy(null)
      setConfirming(null)
      if (!result.ok) setError(result.message)
      else setCancelled(true)
    })
  }

  return (
    <div className="space-y-4">
      {error && <Alert tone="error">{error}</Alert>}
      {cancelled && (
        <Alert tone="success" title="Shift cancelled">
          This shift is no longer on your schedule.
        </Alert>
      )}

      <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line">
        {shifts.map((shift) => {
          const basePath = `/polling-locations/${shift.electionSlug}/${
            shift.locationKind === 'early_voting' ? 'early-voting' : 'election-day'
          }`
          const isBusy = busy === shift.assignmentId && pending

          return (
            <li
              key={shift.assignmentId}
              className="flex flex-col gap-3 bg-surface px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0">
                <p className="text-xs font-medium uppercase tracking-widest text-subtle">
                  {shift.electionName}
                </p>
                <p className="mt-0.5 font-medium">{formatElectionDate(shift.startsAt)}</p>
                <p className="mt-0.5 tabular-nums text-muted">
                  {formatShiftRange(shift.startsAt, shift.endsAt)} ·{' '}
                  {SLOT_LABEL[shift.slot]}
                  {shift.attendance === 'no_show' && ' · No-show'}
                  {shift.attendance === 'checked_in' && ' · Checked in'}
                </p>
                <p className="mt-1 text-sm text-subtle">
                  <Link
                    href={`${basePath}/${shift.locationSlug}`}
                    className="underline underline-offset-4 hover:text-foreground"
                  >
                    {shift.locationName}
                  </Link>{' '}
                  · {shift.locationStreet}, {shift.locationCity}
                </p>
              </div>

              {cancellable && shift.attendance !== 'no_show' && (
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <a href={`/api/calendar/${shift.assignmentId}`} download className="inline-flex min-h-12 items-center rounded-md px-3 text-sm font-medium text-accent underline underline-offset-4">
                    Add to calendar
                  </a>
                  {confirming === shift.assignmentId ? (
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                      <span className="text-base text-muted sm:text-sm">Give up this shift?</span>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => cancel(shift.assignmentId)}
                        className="inline-flex min-h-12 w-full items-center justify-center rounded-md border border-danger/50 bg-danger-soft px-4 text-base font-medium text-danger disabled:opacity-50 sm:w-auto sm:text-sm"
                      >
                        {isBusy ? 'Cancelling…' : 'Yes, cancel'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirming(null)}
                        className="inline-flex min-h-12 w-full items-center justify-center rounded-md border border-line-strong px-4 text-base text-foreground sm:w-auto sm:text-sm"
                      >
                        Keep it
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirming(shift.assignmentId)}
                      className="inline-flex min-h-12 w-full items-center justify-center rounded-md border border-line-strong bg-surface px-4 text-base font-medium text-muted transition-colors hover:border-danger hover:text-danger sm:w-auto sm:text-sm"
                    >
                      Cancel shift
                    </button>
                  )}
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}