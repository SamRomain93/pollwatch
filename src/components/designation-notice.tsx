import { Alert } from '@/components/ui'
import type { ElectionWithDeadlines } from '@/lib/queries/elections'
import { ELECTION_TZ, formatElectionDate, formatElectionTime } from '@/lib/time'
export function DesignationNotice({ election }: { election: ElectionWithDeadlines }) {
  const rows = [
    {
      label: 'Early voting shifts',
      at: election.designationDeadlineEarlyVoting,
      passed: election.earlyVotingDeadlinePassed,
    },
    {
      label: 'Election Day shifts',
      at: election.designationDeadlineElectionDay,
      passed: election.electionDayDeadlinePassed,
    },
  ].filter((r): r is { label: string; at: Date; passed: boolean } => r.at !== null)

  if (rows.length === 0) return null

  const allPassed = rows.every((r) => r.passed)

  return (
    <Alert
      tone={allPassed ? 'error' : 'warning'}
      title={allPassed ? 'The listed designation deadlines have passed' : 'Designation deadlines'}
    >
      <p>A shift reservation does not authorize you to serve. Confirm the filing requirements and any earlier organizer deadlines before signing up.</p>
      <ul className="mt-2 list-disc pl-5">
        {rows.map(({ label, at, passed }) => (
          <li key={label}>{label}: {formatElectionDate(at)}, {formatElectionTime(at)} {ELECTION_TZ}{passed ? ' (passed)' : ''}</li>
        ))}
      </ul>
    </Alert>
  )
}
