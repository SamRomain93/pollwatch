# Upgrading standalone PollWatcher

This release supports a new database, **standalone 0.1.0** through `0018_next_cycle_interest`, **standalone 0.2.0** through `0022_mfa`, or **standalone 0.2.1 or 0.3.0** through `0023_mail_preferences`, each with its unmodified migration history. A database with the same table names is not evidence of compatible migrations. Do not reuse another installation’s database or rewrite its migration journal. The schema is forward-only. Keep the previous source and settings until the cutover is accepted.

For **0.3.0**, fresh installs omit two historical region defaults from the baseline and generated snapshots. Both defaults were already removed by `0019_portable`. The startup runner accepts only the exact archived initial checksum paired with the new baseline, a recognized standalone ledger prefix and matching timestamps and subsequent checksums. It never replaces an existing ledger entry. 0.2.1 needs no new SQL. Preserve the time zone, database, encryption keys and existing owner settings. Never run the fresh-server launcher on an existing site. Existing installations should confirm their state, public contact details and formerly optional defaults in Branding before importing more sites.

The normal offline test uses the pinned neutral baseline. For a release rehearsal against the original SQL, a maintainer may place the exact `drizzle/0000_init.sql` from a verified earlier standalone ZIP in the disposable test checkout as `.qa/predecessor-init.sql`, then run `npm run db:drill -- --tests`. Both drills verify the full predecessor fingerprints before executing SQL. Never package this private fixture or use it as a production migration directory.

Version 0.2.1 copies existing mail blocks and invitation withdrawals into separate address lists. It cannot recover preferences already deleted under an older version. Pause invitation imports and sending until you reconcile previously erased addresses against authorized suppression records. When in doubt, leave those contacts out. Rebuild the bundled proxy and reload any open shift boards.

## Rehearse before cutover

1. Unpack into a **new directory**. Verify the version and digest against the release you intended to use. Read [the changes](../CHANGELOG.md). Do not copy private credentials, databases or logs into a source checkout.
2. In a clean development environment, with Node 24 and PostgreSQL 17 tools on PATH, run `npm ci --ignore-scripts` and `npm run release:verify`. The PostgreSQL drill creates a local, isolated cluster, tests the pinned old journal and a synthetic upgrade, checks a fresh install, exercises concurrent seat claims, then restores a full dump into a different database. This proves the code path, not your particular backup.
3. Before maintenance, verify your **own** backup. Preserve the server settings and encryption keys separately in restricted storage. Use your host’s database snapshots or a full PostgreSQL custom-format dump. An emailed CSV or a spreadsheet export cannot restore sign-ins, scope, consent, settings or audit history. Protect backups like the live database and expire them under your retention policy.
4. Restore into a separate, private database with the required roles. On a self-hosted server the template below uses named libpq services configured privately by the operator. Create the empty rehearsal database first. Confirm the server, database and owner in each service before proceeding. The two services must be different. Do not put passwords in command arguments.

   ```sh
   umask 077
   pg_dump --dbname='service=pw_source' --format=custom --file=before-upgrade.dump
   pg_restore --exit-on-error --single-transaction --dbname='service=pw_rehearsal' before-upgrade.dump
   ```

5. Block outbound delivery and scheduler access in the rehearsal environment. Point only the new copy at the **rehearsal** database using private settings. Confirm every alternative database variable points at rehearsal or is absent. Apply reviewed migrations in order. Never seed a restored installation. Compare counts, assignment times, authorizations, enrollment status, anonymized sample records and ledger hashes. Test sign-in, recovery, restricted access, exports, suppression lists and backup recovery before scheduling downtime. Never send to restored contacts.

For the supported predecessor, run the new app privately with `DATABASE_ALLOW_UPGRADE=1` and **without** `SETUP_TOKEN`. At startup, the app verifies the journal before applying the bundled changes. After the upgrade, remove the permission, restart, and check `/admin/health` as the existing owner. Use this process first for the isolated rehearsal and only later for the planned cutover. Do not leave permission enabled for future releases or use manual journal edits to get past an error.

## Cut over and recover

- Schedule a quiet window. Pause scheduled jobs, outgoing notifications and writes on all older instances. Close enrollment, take a final verified backup, then stop the old version. Keep private server settings, the public origin, election time zone and authentication keys consistent. Changing the time zone does not move stored instants.
- Deploy the tested artifact privately. Apply the same ordered migration procedure. Stop on any ledger mismatch or error. Do not run two versions against the same database. Sign in as the existing owner, not through a fresh install. Review the health checklist, privacy, eligibility, retention, branding, administrator two-factor setup and notices **before** enabling collection. New nullable fields do not erase old information or establish new consent. Review older records separately before using them for outreach. Check affected volunteers before changing assignments.
- Smoke-test with authorized test users. Re-enable services one at a time. Check the public form from a signed-out browser and verify the first assignment, notification status and printed roster. Keep automated deletion disabled until retention and legal holds are reviewed.
- If a check fails, keep writes and scheduled jobs paused. Restore into a separate empty database from the final verified pre-upgrade snapshot. Point the previous application and its matching settings to that restored database, verify counts, logins, permissions and pending deliveries, then switch traffic. Preserve the failed database privately for reconciliation. Reconcile any later writes and queued sends before retrying. Never attempt a downgrade by deleting migration rows, dropping a volume, or running the old app on a partially upgraded schema.
