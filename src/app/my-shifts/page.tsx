import type { Metadata } from 'next'
import Link from 'next/link'

import { MyShiftsList } from '@/components/my-shifts-list'
import { Alert, ButtonLink, EmptyState, PageHeader, PageShell } from '@/components/ui'
import { requireVolunteer } from '@/lib/auth/dal'
import { describeReminderSchedule } from '@/lib/config'
import { getMyShifts } from '@/lib/queries/locations'

import { signOut } from '../sign-in/actions'

export const metadata: Metadata = { title: 'My Shifts' }

export default async function MyShiftsPage(props: PageProps<'/my-shifts'>) {
  const justReset = (await props.searchParams).reset === '1'
  const user = await requireVolunteer('/my-shifts')
  const shifts = await getMyShifts(user.volunteerId)
  const upcoming = shifts.upcoming.filter((shift) => shift.attendance !== 'no_show')
  const past = shifts.past.filter((shift) => shift.attendance !== 'no_show')
  const noShows = [...shifts.past, ...shifts.upcoming].filter((shift) => shift.attendance === 'no_show')

  return (
    <PageShell>
      <PageHeader
        eyebrow={`Signed in as ${user.username}`}
        title={user.firstName ? `Your shifts, ${user.firstName}` : 'Your shifts'}
        lede={
          upcoming.length > 0
            ? `We will email you a reminder ${describeReminderSchedule()} each shift.`
            : 'You have no upcoming shifts.'
        }
        actions={
          <>
            <ButtonLink href="/polling-locations">Add a shift</ButtonLink>
            <ButtonLink variant="secondary" href="/availability">My availability</ButtonLink>
            {upcoming.length > 0 && (
              <a href="/api/calendar" download className="inline-flex min-h-11 items-center justify-center rounded-md border border-line-strong px-4 py-2 text-sm font-semibold hover:bg-surface-muted">
                Download shift calendar
              </a>
            )}
            <form action={signOut} className="w-full sm:w-auto">
              <button
                type="submit"
                className="inline-flex min-h-11 w-full items-center justify-center rounded-md border border-line-strong bg-surface px-4 py-2.5 text-base font-semibold transition-colors hover:bg-surface-muted sm:w-auto sm:text-sm"
              >
                Sign out
              </button>
            </form>
          </>
        }
      />

      {justReset && (
        <div className="mb-8">
          <Alert tone="success" title="Password updated">
            You are signed in with your new password. Any other device you were signed in on has
            been signed out.
          </Alert>
        </div>
      )}

      {upcoming.length === 0 && past.length === 0 && noShows.length === 0 ? (
        <EmptyState title="No shifts yet">
          <p>
            Head to{' '}
            <Link
              href="/polling-locations"
              className="text-accent underline underline-offset-4"
            >
              polling locations
            </Link>{' '}
            to pick the days and hours you can cover.
          </p>
        </EmptyState>
      ) : (
        <div className="space-y-10">
          {upcoming.length > 0 && (
            <section>
              <h2 className="mb-3 text-xs font-semibold uppercase tracking-widest text-subtle">
                Upcoming ({upcoming.length})
              </h2>
              <MyShiftsList shifts={upcoming} cancellable />
            </section>
          )}

          {past.length > 0 && (
            <section>
              <h2 className="mb-3 text-xs font-semibold uppercase tracking-widest text-subtle">
                Past
              </h2>
              <MyShiftsList shifts={past} cancellable={false} />
            </section>
          )}
          {noShows.length > 0 && (
            <section>
              <h2 className="mb-3 text-xs font-semibold uppercase tracking-widest text-subtle">No-shows</h2>
              <MyShiftsList shifts={noShows} cancellable={false} />
            </section>
          )}
        </div>
      )}
    </PageShell>
  )
}