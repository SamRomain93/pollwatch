import { Alert } from '@/components/ui'
import {
  ELECTION_DAY_CLOSED_NOTE,
  ELECTION_DAY_DATE,
  ELECTION_DAY_DEADLINE_NOTICE,
  NEXT_CYCLE_NOTE,
  electionDaySignupsClosed,
} from '@/lib/signups'

/**
 * The Election Day deadline, or the closed note once that deadline has passed.
 * Renders nothing for any other election date.
 */
export function ElectionDayDeadlineNotice({
  electionDate,
  now = new Date(),
}: {
  electionDate: string
  now?: Date
}) {
  if (electionDate !== ELECTION_DAY_DATE) return null

  const closed = electionDaySignupsClosed(electionDate, now)
  return (
    <Alert tone="warning">
      <p className="text-base font-semibold">
        {closed ? ELECTION_DAY_CLOSED_NOTE : ELECTION_DAY_DEADLINE_NOTICE}
      </p>
      {closed ? <p className="mt-1 text-base">{NEXT_CYCLE_NOTE}</p> : null}
    </Alert>
  )
}
