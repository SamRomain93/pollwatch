# Changes

## 0.4.1

- Keep the month and day you type or paste, including January dates without a leading zero. The form now rejects bare years and ambiguous shortcuts instead of guessing. Use all eight digits for dates entered without separators.
- The volunteer roster and export now distinguish disabled sign-ins from active accounts and pending confirmations. The dashboard counts only active volunteer accounts.
- Custom email forms can use the default message fields without a body mapping. Multipart attachments still require a file field.
- Local Docker Compose passes the election time zone to both the build and the running app.
- The Registered column in volunteer exports and the dates in spreadsheet filenames use the installation’s local calendar.
- Contributors can run `npm run typecheck` before the first build.
- Birthdate checks now follow the installation’s time zone, even when the server is in a different time zone. Enter all four year digits when two centuries are possible. Legacy birthday cutoffs now change at local midnight. Local eligibility rules have not changed. No database migration is needed from 0.4.0.

## 0.4.0

- Choose authenticated SMTP, a preset or a custom HTTPS API for email. Optional SMS now supports JSON or form bodies, configurable authentication, receipt mapping and explicit acceptance checks. Existing relay settings still work. Signed inbound STOP and number-specific consent are still required.
- Configure optional server-side transports and jobs in Compose without editing the image. The app now restarts with the Docker daemon unless explicitly stopped. Recheck private environment settings before restarting; do not configure a live service in a test deployment.
- Added a hosting guide, tool-neutral contributor instructions, issue forms, release checks and an isolated SMTP/HTTPS protocol exercise. Clarified authorship under the existing MIT license.
- Sign-in links follow each intake policy. Expired links route to account recovery, even while intake is closed. Election and location overviews use saved seat totals rather than template counts.
- New accounts, resets and operator tools share one password policy. Known mail configuration and suppression failures no longer replace activation links. Changing a phone detaches the previous callback contact while preserving STOP and replay records.
- The migration check covers quoted and unquoted public tables. The source CI job and Docker installer both use PostgreSQL 17.
- No database migration since 0.3.0. The maintenance command and native release drill now use the same migration checks as startup. **All non-console email transports require an explicit verified `EMAIL_FROM`.** Keep existing settings and keys; follow [the upgrade guide](docs/upgrading.md), not the new-site launcher.

## 0.3.0

Start a new site from `START-HERE.html`. Set the public organization, jurisdiction, state and contact as part of the one-time owner claim. A private recovery address is never substituted for the public contact. Public phone numbers are optional and validated before they can become dial links. The schedule preview and saved election share the state selected for rows with missing states. Intake remains off until reviewed.

The roster shows the current eligibility attestation independently of legacy fields. Volunteers can find availability and invitation preferences from their account menu and shifts. Suppressed addresses are recognized across exports, invitations, warnings and standalone administrator alerts.

A delayed confirmation uses the current public contact, not the sample address. Fresh installations send generic delivery notices to the monitored reply or sender mailbox. See [mail settings](docs/email.md) before enabling detailed alerts.

The example data and new database baseline have no geographic default. For an existing installation, read [Upgrading](docs/upgrading.md) before changing versions. Do not run a fresh-site launcher on an existing installation.

## 0.2.1

Use this candidate instead of 0.2.0. [Rehearse the upgrade](docs/upgrading.md) before enabling collection or sending invitations. Migration `0023_mail_preferences` preserves existing email blocks. If records were already erased on an earlier version, reconcile missing withdrawals from authorized suppression records before resuming outreach.

- Keep invitation withdrawals separate from global email blocks across deletion and reimport. Verified volunteers can opt out with intake paused. Limit provider diagnostics to fixed messages and known statuses.
- Support removal of long interest addresses and expire abuse-prevention records on intake and scheduled cleanup.
- Scope roster history by assignment site, protect all CSV headers and data against formula interpretation, and sanitize forwarded identity headers in the bundled proxy.
- Invalidate stale bookings on site changes, even at the same street address. Recheck conflicts and qualifications before reopening a no-show.

## 0.2.0

Standalone release candidate. Use a dedicated PostgreSQL database. Review the [upgrade and restore procedure](docs/upgrading.md) before changing an existing standalone system.

- Browser owner setup, migration verification, installation health, Docker Compose, a Vercel/Supabase deployment template and optional administrator two-factor authentication with recovery codes.
- Configurable site identity and collection policies, with separate interest consent and a default block on collection until privacy setup.
- Reusable sites, election duplication, local exceptions and closure previews, assignment change notices and custom designation exports.
- Per-shift staffing limits, attendance, election participation records and waiting lists. The previous unique primary and backup seat per shift become configurable limits.
- Consent-aware imports and invitations, training and credentials, availability, coverage maps, reports and emergency print sheets.
- Configurable OAuth and signed mail, delivery events, opt-in SMS and suppression lists, scoped APIs, outbound webhooks and private calendar downloads.
- Local database lifecycle, restore drill, owner-managed retention and a self-contained fictional [practice election](public/demo.html).

## 0.1.0

Initial standalone source with spreadsheet location entry, schedule preview, closed enrollment, interest signup and provider-neutral HTTP email mapping. Versions refer only to this standalone distribution.
