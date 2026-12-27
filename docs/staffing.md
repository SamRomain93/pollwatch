# Shift staffing

Each shift has 1–100 poll watcher seats and 0–100 backup seats. Pending and checked-in assignments occupy seats. A no-show frees a seat without deleting the assignment; a cancellation deletes the assignment and records it in cancellation history. Coverage counts configured seats and occupied seats, not just the number of shifts. Leaving or joining a waitlist does not hold a seat.

A backup seat can be claimed after at least one active poll watcher has been assigned. Volunteers and scoped administrators cannot double-book the same person, including on overlapping shifts at different locations or elections. Back-to-back shifts are allowed. New assignments, waitlist entry, and promotion require the volunteer's eligibility attestation; a contact-only import does not qualify. A declined approval or revoked credential for that election blocks placement. Issued credentials, training, birth date, residence confirmation and address are not prerequisites to sign up. Existing sign-up cutoffs still apply, including the optional exception for volunteers who registered earlier.

## Waitlists and replacements

- A signed-in volunteer without a conflicting assignment can join a full shift’s waitlist from its location board. Joining accepts either role but does not confirm an assignment. Volunteers can leave from the same board, including while their queued shift is in progress.
- When a seat is released, eligible backups in assignment order take open poll watcher seats first. Eligible waitlist members then fill any remaining poll watcher seats, then backup seats, ordered by queue entry time with a stable tie-break. A temporarily ineligible entry is skipped, not removed. Completed shifts are not refilled.
- An existing backup can be promoted after enrollment closes, since that is a role change. A waitlist entry cannot become a new assignment while enrollment or its applicable cutoff is closed. An eligible, already queued volunteer can replace a no-show on a shift in progress while enrollment is open.
- Only affected volunteers are notified. Notifications are attempted after the database commit; they are best effort, not proof of delivery. Staff should confirm time-sensitive replacements directly. If an assignment is cancelled, the released seat may already have been reassigned.
- Command's replacement shortlist is narrower than ordinary sign-up: it also requires current approval, training, an issued credential and recorded availability for the full shift. Command can't make a new direct assignment once the shift starts, though it can prepare a draft while the shift is still in progress. Previously queued volunteers can still be placed by the automatic process described above.
- Designation exports omit no-shows, unconfirmed contacts, and volunteers declined or revoked for the selected election. Use **My shifts** to download the signed-in volunteer's active schedule or a single active shift; no-show history is separate from upcoming shifts.

## Integration

The shared capacity trigger is the final database guard. The app also serializes staffing writers under one transaction advisory lock per database to protect volunteer overlaps across distinct shifts. Keep writes on this path and send mail after commit, never inside the staffing transaction.

`fillVacancies(shiftId)` in `@/lib/shifts/fill` may be called after a committed no-show or resize. It locks, fills and notifies only for new changes from that call. To avoid a gap between marking a no-show and filling it, use `withStaffing` and `lockTarget` from `@/lib/shifts/store`, update attendance in that transaction after locking the scoped target, then call `fillLocked(tx, target)`. After commit, pass the returned changes to `notifyReplacements` from `@/lib/shifts/notifications`. These are alternatives; do not call both paths for the same attendance write. If restoring a no-show to an occupied status, also check overlap under the same staffing lock; the database trigger independently checks capacity and cycle status.

For aggregate coverage, sum `primary_capacity + backup_capacity` once per shift and count only assignments whose attendance is not `no_show`. Do not use `sum(distinct capacity)`: different shifts may legitimately have identical capacities. History views can still show no-shows as such.

## Testing

The ordinary Vitest suite skips the PostgreSQL staffing integration tests unless `STAFFING_TEST_DATABASE_URL` points to a disposable, already migrated PostgreSQL database at `127.0.0.1` named `pollwatch_staffing_qa`. Run `node_modules/.bin/vitest run src/lib/shifts/staffing.integration.test.ts --maxWorkers=2` against that fixture only. Tests stub the email transport and exercise real SQL, scopes, concurrent claims, overlap, rollback, FIFO replacement and no-show history.
