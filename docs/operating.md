# Operator guide

## Before opening a site

1. Start the app with a new dedicated database and private server settings. Startup checks and initializes the schema. Claim the first owner at `/install`, then remove the setup token. Follow [installation](installation.md) or, only for the matching standalone predecessor, [upgrade](upgrading.md). Use separate credentials and databases for development, tests and operations. Use a schema owner over a direct connection or session pooler, never a public client, transaction pooler or unrestricted production superuser.
2. Use a monitored public mailbox. As owner, review the [site identity](branding.md), volunteer guide, confirmation and reminder templates and [intake policy](policy.md). Check the privacy and terms pages, contact, eligibility and questions as a signed-out visitor. Eligibility answers are self-attestations, not official verification. Interest and registration each require review and their own switch. Opening an election alone is insufficient.
3. Define your retention, suppression, correction and removal process. Limit access to the roster, audit trail, job results, attempt logs, exports and backups. Confirm that the operator can use the chosen venue data. Set a real privacy contact. The interest list is separate from registration.
4. Set the site origin and mail configuration, then test activation, recovery and reminders with fictional addresses in an isolated environment. Confirm what captains can see with an account for each intended role. Verify the time zone and submission windows before opening enrollment.

## Installation profile

The local wizard creates `.env.local` and does not overwrite it. Edit that file to change local settings. Next and the database, email and admin commands read it; exported shell values take precedence. Use literal values, not shell expressions. Never `source` untrusted files. Use server-managed configuration on a host. Supply public settings at build time **and** to standalone scripts. Restart local development or rebuild for public edits. Do not change zones after creating shifts: stored instants are not rewritten.

- `NEXT_PUBLIC_ORG_NAME`, `NEXT_PUBLIC_JURISDICTION`, `NEXT_PUBLIC_ORG_STATE`: organization, area served and default two-letter state. The name also appears on email. Use a plain display name without mailbox punctuation.
- `NEXT_PUBLIC_ORG_EMAIL`, `NEXT_PUBLIC_ORG_PHONE`: public contact defaults, with phone optional. An explicitly configured non-example mailbox is the legacy detailed confirmation alert destination. Prefer a restricted `CONFIRMATION_ALERT_EMAIL` on the server. See [mail settings](email.md). `NEXT_PUBLIC_PRECINCT_URL` accepts an HTTPS lookup page or `/contact`.
- `NEXT_PUBLIC_TIME_ZONE`: one IANA zone such as `America/Chicago`. Times and dates in forms, exports, emails and schedules use the configured zone. Set your scheduler's daily run time accordingly. `NEXT_PUBLIC_ELIGIBILITY` is the organizer's public eligibility statement. Public fields are never a place for credentials.
- Public environment settings are installation defaults. Owner changes in the branding, wording and policy editors apply at runtime. Use `/admin/health` to review readiness, `/admin/setup` to import sites or open and close sign-ups, and `/admin/schedule` to customize the calendar. A super admin is not the owner.

## Location sheets

Start with **Download CSV template** or paste a header row and cells from a spreadsheet. Use one row per site. For manual entry use **Add a location** on an empty or standard template sheet, then **Add to sheet**. A custom sheet can be edited directly in the text box. Clear it before replacing it with a file.

- `name`, `street`, `city` are required. Common headings such as `Site`, `Address` and `Postal Code` work. Remove unrelated columns. Do not include volunteers, contacts or notes about people.
- `state` defaults to the state shown in the browser preview. The command-line importer uses the explicit build setting. If no state is configured, supply a state on every row. Keep `zip` as text, either five digits or ZIP+4. Do the same for precincts so `001` stays `001`. In `precincts`, separate Election Day codes with spaces. Codes must be unique across the sheet. Leave this field empty for early voting.
- `slug` is a stable site key. Leave it blank to derive it from the name, or supply a unique value of lowercase letters, digits and hyphens. Give identically named sites different keys. Site keys are shared across elections of the same location type. Reusing one requires identical details and precincts. To record a different address or precinct set without changing history, use a new key.
- Use UTF-8 CSV (quote fields containing commas) or tab-separated text. No formulas. Maximum 1,500 locations and 180,000 characters per sheet. Browser uploads also have a 180,000-byte limit. If the combined browser preview is too large, use the file importer within the same row, character and shift limits.
- The basic importer uses the same windows at each site and initially includes every early date, even weekends. Early voting must end before Election Day. Shifts must be ordered and non-overlapping. The importer rejects skipped or ambiguous local times, more than 24 windows per day, over 120 early dates or more than 50,000 shifts in one import.
- Keep enrollment closed and use [scheduling](scheduling.md) to review holidays, weekend exclusions, site and date exceptions, staffing levels and venue edits. Preview the impact before applying. Check notices to anyone affected. Reuse sites or duplicate an election for the next cycle instead of overwriting historical shifts.

## File imports

Use `data/example/` only as a model. Create `data/local/` on the operator machine. Copy the example files, replace the fictional data and training notice, or omit the early CSV and early period together. Keep sign-ups closed for review. Never commit local files. With a dedicated local database, run:

```sh
npm run db:check -- --local-data   # parse, validate and count; no DB connection
npm run db:seed -- --local-data    # apply the transaction
```

`db:check` checks the inputs, not conflicts with existing database records. A failed import rolls back the entire batch. Review the resulting schedules in Admin → Setup. For an explicitly reviewed remote import, use `npm run db:seed -- --local-data --allow-remote` only after verifying the target, taking a protected backup and rehearsing the import. The bundled example is restricted to loopback.

- `elections.json`: an array with a stable `slug`, `name`, `kind` (`primary`, `general`, `municipal`, `special`), `electionDate` (`YYYY-MM-DD`) and `electionDayShifts` (`start` and `end` as `HH:mm`). `earlyVoting` may be omitted; its `start` and `end` dates are inclusive, with the same windows each day. `designationDeadlines.earlyVoting` and `.electionDay` are optional local timestamps (`YYYY-MM-DDTHH:mm`, without offset). All times are local to the configured election zone. A displayed designation deadline is not itself an enrollment cutoff.
- `isActive` controls visibility; `shiftSignupsOpen` defaults to false. A closed note is inserted with a new election. Later edits to it are managed through the owner's content editor. `src/lib/signup-policy.ts` is an optional additional schedule for one date range, disabled by default. Its time cutoffs use explicit UTC offsets. An exception for a prior registration applies only if configured. Review overlapping cycles before enabling this module.
- `early-voting-locations.csv` and `election-day-locations.csv`: follow the location sheet rules above. Each election in one batch receives the same applicable sites. For different site lists, import separately. A batch can contain up to 40 elections. Re-importing an existing election with identical shifts can update metadata, including enrollment and visibility flags. Do not accidentally reopen an election with an old file. Replacing or omitting existing shifts is rejected. This importer is not a way to delete sites or move volunteer assignments.

## Configuration

- `DATABASE_URL` selects the database for both runtime and CLI. Only `application_name` and `connect_timeout` query options are accepted. Configure TLS outside the URL. Certificate verification is on by default. Supply `DATABASE_CA_CERT` for a custom CA if needed. Never disable verification for a remote host. `DATABASE_POOL_MAX` defaults to 5. The optional [Marketplace deployment](installation.md#vercel-with-supabase) uses a dedicated session binding **instead of** `DATABASE_URL` and defaults to the project's production domain.
- `SITE_URL` is the canonical HTTPS origin, without a path or credentials. It is used in account links. Use HTTP only for local development. Deploy behind a trusted proxy that overwrites incoming forwarding headers and supplies the true client address for rate limiting. Use HTTPS for production session cookies.
- `GUIDE_CONTACT` is optional server-side text shown to **all signed-in users**, not an administrator secret. Do not put credentials there. No private training materials are bundled.
- See [email setup](email.md) for delivery providers, API mapping, diagnostics and test mail. A key alone does not select a service. Use `console` only for local fictional data. Check `SITE_URL` before invitations. Review [delivery and optional SMS](delivery.md) for separate consent and suppression requirements. See [integrations](integrations.md) for private calendars, scoped keys and the optional authenticated `POST /api/cron/webhooks` job.
- No schedules are installed. Optional GET endpoints require an Authorization header with the Bearer scheme and the value of `CRON_SECRET`. Use a strong independent value. Without it jobs return 503; unauthorized requests return 401. `/api/cron/confirmations` handles queued status and retries (suggested interval: 10 minutes). `/api/cron/reminders` is daily, using 7, 2 and 1 day offsets. `/api/cron/digest` is daily, skips empty digests and can be paused with `DIGEST_PAUSED=1`.
- Leave `/api/cron/backup` unscheduled and `BACKUP_EMAIL` empty unless the organization has specifically approved delivery of sensitive CSV attachments. `npm run db:backup` also produces sensitive files. These exports do not include the interest list or replace an encrypted database backup and a tested restore process.

## Retention and removal

Erasure redacts audit entries by linked identifiers, not by matching display names. Review older unlinked entries separately: only redact those where you have confirmed the subject. Delivery receipts are removed, but contact details are detached from replay IDs instead of deleting the IDs. See [delivery retention](delivery.md#privacy-retention-and-erasure).

In `/admin/retention`, decide separately how long to keep interests and volunteer records. Zero disables age-based expiry for that category. Otherwise choose 30 to 3,650 days. Preview the records due for removal, or review a specific address for a removal request. Confirm only after checking obligations to keep election records. A batch can remove up to 250 of each category. Administrative accounts and volunteers with current or future participation, assignments or waitlist commitments are protected. Removing volunteer data also removes linked volunteer access and history. Do not use this to correct an email address.

Schedule `POST /api/cron/retention` hourly from a trusted scheduler with a Bearer `CRON_SECRET` of at least 32 characters. Even with automatic profile removal disabled, each run prunes interest-request identifiers and hashed IPs older than the one-hour limiter window. New interest reservations also prune expired attempts. Without either event, expired entries remain stored.

Automatic profile removal is off by default. Enable it only after approving the policy and resolving any holds. Monitor response counts. Disable automatic profile removal during a hold. If a hold covers security logs, preserve those separately before new requests or cleanup. Exports, backups, logs and copies held by providers have their own deletion schedules.

Mail suppressions, invitation withdrawals and SMS STOP entries survive removal so a later import cannot undo an opt-out. Keep these address or phone records protected, and explain the exception in your notice. Verified volunteers can turn off invitations in My availability even when collection is paused. Renewing invitation permission requires open intake and a fresh choice by the verified volunteer. It never lifts a global delivery block.

## Deployment checks

Run `npm run build` before `npm run typecheck`, then `npm run start`. Use a TLS-terminating proxy and the correct public host. Test unauthenticated redirects and signed-in roles, interest-only and open registration, activation, password recovery, release and reassignment, and the effect of revoking access. Confirm suppression and retry behavior before enabling jobs. Re-check public copy and permission boundaries each cycle. Closing enrollment does not erase historical records or switch off existing mail jobs.
