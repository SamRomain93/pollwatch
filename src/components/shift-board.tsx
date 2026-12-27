'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState, useTransition } from 'react'

import { assignShift, releaseShift } from '@/app/admin/actions'
import { claimSlot, joinWaitlist, leaveWaitlist, releaseSlot, searchShiftVolunteers } from '@/app/polling-locations/actions'
import { Alert, INPUT_CLASS, SHEET_CLASS } from '@/components/ui'
import { SLOT_LABEL } from '@/lib/config'
import type { ShiftView } from '@/lib/queries/locations'
import { formatElectionDate, formatShiftRange } from '@/lib/time'

const primaryAction = 'inline-flex min-h-12 items-center justify-center rounded-md bg-accent px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-accent-hover disabled:opacity-50'

export type BoardShift = ShiftView & { revision: string }

type Props = {
  shifts: BoardShift[]
  /**
   * `anonymous`  — not signed in, prompt to sign in
   * `staff`      — signed in as an admin, which has no volunteer record to book against
   * `volunteer`  — signed in and able to claim
   */
  viewer: 'anonymous' | 'staff' | 'volunteer'
  signInHref: string
  signupBlock?: 'registration' | 'cycle'
  /**
   * Whether this viewer may assign and release here. Presentation only — the
   * server re-checks the capability and the scope inside the writing statement.
   */
  canAssign?: boolean
  /**
   * Removing someone who already holds a slot. Stays allowed after new
   * sign-ups close, because that is not a new claim.
   */
  canRemove?: boolean
  /** Sign-ups are closed for this election — show the board, offer nothing new. */
  signupsClosed?: boolean
}

export function ShiftBoard({
  shifts,
  viewer,
  signInHref,
  signupBlock,
  canAssign = false,
  canRemove = false,
  signupsClosed = false,
}: Props) {
  const router = useRouter()
  const canSignUp = viewer === 'volunteer' && !signupsClosed && !signupBlock
  const [pending, startTransition] = useTransition()
  const [busySlot, setBusySlot] = useState<string | null>(null)
  const [message, setMessage] = useState<{
    tone: 'error' | 'success'
    title: string
    text: string
    href?: string
    hrefLabel?: string
  } | null>(null)

  const byDate = new Map<string, BoardShift[]>()
  for (const shift of shifts) {
    const list = byDate.get(shift.shiftDate) ?? []
    list.push(shift)
    byDate.set(shift.shiftDate, list)
  }

  function run(
    key: string,
    work: () => Promise<{
      ok: boolean
      message?: string
      title?: string
      href?: string
      hrefLabel?: string
    }>,
  ) {
    setBusySlot(key)
    setMessage(null)
    startTransition(async () => {
      const result = await work().catch<Awaited<ReturnType<typeof work>>>(() => ({
        ok: false,
        message: 'We could not confirm the change. Check the refreshed board before trying again.',
      }))
      router.refresh()
      setBusySlot(null)
      setMessage(
        result.ok
          ? {
              tone: 'success',
              title: result.title ?? 'Saved',
              text: result.message ?? 'Saved.',
              href: result.href,
              hrefLabel: result.hrefLabel,
            }
          : {
              tone: 'error',
              title: 'That did not save',
              text: result.message ?? 'Something went wrong.',
            },
      )
    })
  }

  const dates = [...byDate.keys()]
  const [day, setDay] = useState<string>(() => {
    if (dates.length <= 1) return 'all'
    const mine = shifts.find((shift) => shift.onWaitlist || shift.slots.some((slot) => slot.assignments.some((person) => person.isMe)))
    return mine?.shiftDate ?? dates[0] ?? 'all'
  })
  const selectedDay = dates.includes(day) || day === 'all' ? day : (dates[0] ?? 'all')
  const visibleDates = selectedDay === 'all' ? dates : [selectedDay]

  return (
    <div className="space-y-8">
      {message && (
        <div className="sticky top-0 z-10">
          <Alert tone={message.tone} title={message.title}>
            <p>{message.text}</p>
            {message.href && message.hrefLabel && (
              <p className="mt-3">
                <Link
                  href={message.href}
                  className="inline-flex min-h-12 items-center font-semibold text-accent underline underline-offset-4"
                >
                  {message.hrefLabel}
                </Link>
              </p>
            )}
          </Alert>
        </div>
      )}

      {viewer === 'anonymous' && !signupsClosed && (
        <p className="text-base leading-relaxed text-muted">
          Sign in to take a shift. You can look at the times first. After you sign in, press Take
          poll watcher on the hours you can cover.
        </p>
      )}

      {viewer === 'anonymous' && signupsClosed && (
        <Alert tone="info">New sign-ups are closed. Shifts that are already taken stay listed below.</Alert>
      )}
      {viewer === 'volunteer' && !signupsClosed && signupBlock && (
        <Alert tone="info">
          {signupBlock === 'registration' ? <>
            <Link href="/availability" className="font-medium text-accent underline underline-offset-4">Complete volunteer registration</Link>
            {' before signing up for shifts or joining a waitlist.'}
          </> : 'You are not eligible to sign up for this election. Contact your coordinator.'}
        </Alert>
      )}

      {viewer === 'staff' && (
        <Alert tone="info">
          <p>
            {/*
              Only claimed when it is true. Before scope was applied this held
              for every admin; now a captain looking at a location outside their
              areas sees "filled" and no names, and telling them otherwise
              reads as a fault in the page. A closed kind is a different case:
              names stay visible and removal still works.
            */}
            {signupsClosed && canRemove
              ? 'New sign-ups are closed, so you cannot assign anyone new. You can still remove someone who is already signed up. '
              : canAssign
                ? 'Names below are visible to you, and you can assign or remove people here. '
                : 'This location is outside the areas assigned to you, so names are hidden. '}
            To take a shift yourself,{' '}
            <Link href="/register" className="font-medium text-accent underline underline-offset-4">
              add your volunteer details
            </Link>
            . The organizer uses them for designation paperwork. You keep the same login.
          </p>
        </Alert>
      )}

      {dates.length > 1 && (
        <div className="max-w-md">
          <label htmlFor="shift-day" className="mb-1.5 block text-base font-medium">
            Which day?
          </label>
          <select
            id="shift-day"
            value={selectedDay}
            onChange={(event) => setDay(event.target.value)}
            className={INPUT_CLASS}
          >
            {dates.map((date) => (
              <option key={date} value={date}>
                {formatElectionDate(byDate.get(date)![0].startsAt)}
              </option>
            ))}
            <option value="all">All days</option>
          </select>
          <p className="mt-2 text-base leading-relaxed text-muted">
            {selectedDay === 'all'
              ? `All ${dates.length} days.`
              : 'Showing one day so the list stays short. Choose All days to see every shift.'}
          </p>
        </div>
      )}

      {shifts.length === 0 && (
        <div className="rounded-xl border border-line bg-surface px-5 py-8 text-center">
          <p className="font-medium">Every shift here has already started.</p>
          <p className="mt-2 text-base text-muted">
            Shifts disappear once they begin. Try another location, or another day.
          </p>
        </div>
      )}

      {visibleDates.map((date) => {
        const dayShifts = byDate.get(date) ?? []
        const openCount = dayShifts.reduce(
          (sum, shift) => sum + shift.slots.reduce((n, role) => n + role.capacity - role.filled, 0),
          0,
        )

        return (
          <section key={date}>
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-lg font-semibold tracking-tight">
                {formatElectionDate(dayShifts[0].startsAt)}
              </h2>
              <p className="text-base text-subtle">
                {signupsClosed ? 'Closed' : openCount === 0 ? 'Fully covered' : `${openCount} unfilled`}
              </p>
            </div>

            <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line">
              {dayShifts.map((shift) => {
                const mine = shift.slots.some((role) => role.assignments.some((person) => person.isMe))
                const full = shift.slots.every((role) => role.filled >= role.capacity)
                const waitKey = `${shift.id}:waitlist`
                const canJoin = canSignUp && !shift.started && full && !mine && !shift.myNoShow
                return (
                  <li key={shift.id} className="space-y-4 bg-surface px-5 py-4">
                    <p className="font-medium tabular-nums">
                      {formatShiftRange(shift.startsAt, shift.endsAt)}{shift.started && ' · In progress'}
                    </p>
                    <div className="grid gap-4 sm:grid-cols-2">
                      {shift.slots.map((role) => {
                        const key = `${shift.id}:${role.slot}`
                        const label = SLOT_LABEL[role.slot]
                        const open = role.filled < role.capacity && !role.blockedReason && !signupsClosed && !shift.started
                        const busy = busySlot === key && pending
                        return (
                          <div key={key} className="min-w-0 space-y-2 rounded-lg border border-line p-3">
                            <p className="font-medium">
                              {label} <span className="font-normal tabular-nums text-muted">· {role.filled}/{role.capacity} filled</span>
                            </p>
                            {role.assignments.map((person) => (
                              <div key={person.assignmentId} className="flex flex-wrap items-center justify-between gap-2">
                                <span className="break-words text-sm text-muted">{person.isMe ? `${person.name} (you)` : person.name}</span>
                                {person.isMe && viewer === 'volunteer' && !shift.myNoShow && (
                                  <a href={`/api/calendar/${person.assignmentId}`} download className="inline-flex min-h-11 items-center px-2 text-sm font-medium text-accent underline underline-offset-4">
                                    Add to calendar
                                  </a>
                                )}
                                {(person.isMe || canRemove) && (
                                  <button
                                    type="button"
                                    disabled={pending}
                                    onClick={() => run(person.assignmentId, async () => {
                                      const result = person.isMe
                                        ? await releaseSlot(person.assignmentId)
                                        : await releaseShift({ assignmentId: person.assignmentId })
                                      return result.ok
                                        ? { ok: true, title: person.isMe ? 'Shift cancelled' : 'Removed', message: person.isMe ? 'This shift is no longer on your schedule.' : 'Removed from this shift.' }
                                        : result
                                    })}
                                    className="inline-flex min-h-11 items-center rounded-md border border-line px-3 text-sm font-medium text-muted hover:border-danger hover:text-danger disabled:opacity-50"
                                    aria-label={person.isMe ? `Cancel your ${label.toLowerCase()} seat` : `Remove ${person.name}`}
                                  >
                                    {busySlot === person.assignmentId && pending ? 'Saving…' : person.isMe ? 'Cancel shift' : 'Remove'}
                                  </button>
                                )}
                              </div>
                            ))}
                            {role.blockedReason && !signupsClosed && !shift.started && <p className="text-sm text-muted">{role.blockedReason}</p>}
                            {open && canAssign ? (
                              <AssignSlot shiftId={shift.id} label={label} busy={pending} onAssign={(volunteerId) => run(key, async () => {
                                const result = await assignShift({ shiftId: shift.id, volunteerId, slot: role.slot, revision: shift.revision })
                                return result.ok ? { ok: true, title: 'Assigned', message: result.message ?? `${label} assigned.` } : result
                              })} />
                            ) : open && viewer === 'anonymous' ? (
                              <Link href={signInHref} className={primaryAction}>
                                Sign in to take {label.toLowerCase()}
                              </Link>
                            ) : open && canSignUp && !mine && !shift.myNoShow ? (
                              <button type="button" className={primaryAction} disabled={pending} onClick={() => run(key, async () => {
                                const result = await claimSlot(shift.id, role.slot, shift.revision)
                                return result.ok ? {
                                  ok: true, title: 'You are signed up',
                                  message: `${label} on ${formatElectionDate(shift.startsAt)}, ${formatShiftRange(shift.startsAt, shift.endsAt)}.`,
                                  href: '/my-shifts', hrefLabel: 'See it on My shifts',
                                } : result
                              })}>
                                {busy ? 'Saving…' : `Take ${label.toLowerCase()}`}
                              </button>
                            ) : null}
                          </div>
                        )
                      })}
                    </div>
                    {shift.myNoShow && <p className="text-sm text-muted">Your attendance was recorded as a no-show.</p>}
                    {(shift.onWaitlist || canJoin) && (
                      <div className="flex flex-wrap items-center gap-3">
                        <button type="button" disabled={pending} className={primaryAction} onClick={() => run(waitKey, async () => {
                          const result = shift.onWaitlist ? await leaveWaitlist(shift.id) : await joinWaitlist(shift.id, shift.revision)
                          return result.ok ? {
                            ok: true,
                            title: shift.onWaitlist ? 'Left the waitlist' : 'Joined the waitlist',
                            message: shift.onWaitlist ? 'This waitlist will no longer assign you a seat. Check My shifts for any existing assignments.' : 'Joining does not reserve a seat. Check My shifts for assignments.',
                          } : result
                        })}>
                          {pending && busySlot === waitKey ? 'Saving…' : shift.onWaitlist ? 'Leave waitlist' : 'Join waitlist'}
                        </button>
                        <p className="text-sm text-muted">
                          {shift.onWaitlist
                            ? 'You are on the waitlist. Leave it if you can no longer take this shift.'
                            : 'If a seat opens, the waitlist can assign you as a poll watcher or a backup. Joining is not a signup.'}
                        </p>
                      </div>
                    )}
                    {full && viewer === 'anonymous' && !signupsClosed && !shift.started && <Link href={signInHref} className={primaryAction}>Sign in to join the waitlist</Link>}
                  </li>
                )
              })}
            </ul>
          </section>
        )
      })}
    </div>
  )
}

/**
 * Assigning a volunteer to an open slot.
 *
 * Typing is faster than scrolling a list of hundreds, and an admin fixing
 * coverage on the morning of an election is working against the clock.
 *
 * Search on the server instead of preloading the entire roster. The
 * scope predicate is inside the query, so this can only ever return people the
 * caller could already see, and `assignShift` re-checks both ends anyway.
 */
function AssignSlot({
  shiftId,
  label,
  busy,
  onAssign,
}: {
  shiftId: string
  label: string
  busy: boolean
  onAssign: (volunteerId: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [sheet, setSheet] = useState(false)
  const dialogRef = useRef<HTMLDialogElement>(null)
  const [query, setQuery] = useState('')
  const [matches, setMatches] = useState<
    Array<{ id: string; name: string; city: string | null; precinct: string | null }>
  >([])
  const [searching, setSearching] = useState(false)

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** Bumped per keystroke so a slow response for an old query cannot overwrite a newer one. */
  const seq = useRef(0)

  // Debounced in the handler rather than in an effect: a fast typist makes one
  // request instead of eight, and setting state from an effect is both a React
  // Compiler error here and the wrong shape — the search is caused by typing,
  // not by rendering.
  function onQueryChange(value: string) {
    setQuery(value)
    if (timer.current) clearTimeout(timer.current)
    const request = ++seq.current
    const needle = value.trim()
    if (needle.length < 2) {
      setMatches([])
      setSearching(false)
      return
    }

    setSearching(true)
    timer.current = setTimeout(async () => {
      const result = await searchShiftVolunteers({ shiftId, query: needle }).catch(() => null)
      if (request !== seq.current) return
      setMatches(result?.ok ? (result.data ?? []) : [])
      setSearching(false)
    }, 250)
  }

  function reset() {
    if (timer.current) clearTimeout(timer.current)
    seq.current++
    setOpen(false)
    setSheet(false)
    setQuery('')
    setMatches([])
    setSearching(false)
  }

  useEffect(() => {
    const dialog = dialogRef.current
    if (!sheet || !dialog || dialog.open) return
    dialog.showModal()
  }, [sheet])

  function begin() {
    if (window.matchMedia('(max-width: 767px)').matches) setSheet(true)
    else setOpen(true)
  }

  const typedEnough = query.trim().length >= 2

  const panel = (
    <div className={sheet ? 'flex h-full flex-col' : undefined}>
      <input
        autoFocus
        type="search"
        enterKeyHint="search"
        autoComplete="off"
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
        placeholder={`Who is taking ${label.toLowerCase()}?`}
        aria-label={`Search volunteers for ${label}`}
        className={INPUT_CLASS}
      />

      {typedEnough && (
        <ul className={`mt-2 overflow-y-auto ${sheet ? 'min-h-0 flex-1' : 'max-h-48'}`}>
          {searching ? (
            <li className="px-2 py-3 text-base text-subtle">Searching…</li>
          ) : matches.length === 0 ? (
            <li className="px-2 py-3 text-base text-subtle">
              No eligible, unbooked volunteer in your area matches.
            </li>
          ) : (
            matches.map((person) => (
              <li key={person.id}>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    if (dialogRef.current?.open) dialogRef.current.close()
                    reset()
                    onAssign(person.id)
                  }}
                  className="min-h-12 w-full rounded-md px-2 py-2 text-left text-base hover:bg-accent-soft disabled:opacity-50"
                >
                  {person.name}
                  <span className="block text-sm text-subtle">
                    {person.city}
                    {person.precinct ? ` · precinct ${person.precinct}` : ''}
                  </span>
                </button>
              </li>
            ))
          )}
        </ul>
      )}

      <button
        type="button"
        onClick={() => {
          if (dialogRef.current?.open) dialogRef.current.close()
          else reset()
        }}
        className="mt-2 inline-flex min-h-12 w-full items-center justify-center rounded-md border border-line-strong text-base font-medium"
      >
        Cancel
      </button>
    </div>
  )

  return (
    <>
      {!open && (
        <button
          type="button"
          disabled={busy}
          onClick={begin}
          className="inline-flex min-h-12 w-full min-w-36 items-center justify-center rounded-md border border-dashed border-line-strong bg-surface px-3 py-2.5 text-base font-medium text-muted transition-colors sm:w-auto sm:text-sm hover:border-accent hover:bg-accent-soft hover:text-accent disabled:opacity-50"
        >
          {busy ? 'Adding…' : `Assign ${label.toLowerCase()}`}
        </button>
      )}

      {open && (
        <div className="w-full min-w-0 rounded-md border border-accent/50 bg-surface p-2 sm:w-64">
          {panel}
        </div>
      )}

      {sheet && (
        <dialog
          ref={dialogRef}
          className={SHEET_CLASS}
          onClose={reset}
          aria-label={`Assign ${label}`}
        >
          <div className="flex h-full flex-col p-4 pb-[max(1rem,env(safe-area-inset-bottom))] md:h-auto md:p-4">
            <h2 className="mb-3 text-xl font-semibold">Assign {label.toLowerCase()}</h2>
            {panel}
          </div>
        </dialog>
      )}
    </>
  )
}