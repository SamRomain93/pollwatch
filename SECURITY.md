# Reporting a security or privacy issue

Do **not** post a report, live URL, personal record, screenshot, access link, database dump or credential in a public issue or pull request. Use the repository's private vulnerability reporting channel if enabled. Otherwise obtain a private contact from the maintainer before sharing details. For an incident at a deployed instance, notify that instance's operator privately, not unrelated forks.

Include the affected release or commit, impact, and a minimal reproduction using a disposable local database and made-up data. Do not test other people's systems. The project does not promise a support window or response time. Review fixes before rolling them out to a live installation.

## Deployment boundaries

- Keep the public source and the running installation separate. Do not turn an operational repository public, mirror its history, or reuse its secrets, backups, release artifacts, cloud bindings or domain. Publish only reviewed source. Enable a private reporting channel and verify it before accepting reports.
- Use an empty dedicated PostgreSQL database. Migrations adjust privileges in the public schema. Runtime database access is server-only. RLS prevents direct browser access, but does not replace the application's scope and capability checks. Do not expose database credentials or a privileged client to a browser.
- Use HTTPS and a trusted reverse proxy. Set the canonical `SITE_URL`. Prevent clients from supplying forwarded IP and host headers to the server without the proxy rewriting them. Review operator origins and transport settings before enabling accounts or invitations.
- No personal information belongs in sample data, source, public assets, fixtures, screenshots or logs. Public configuration and all build-time public variables are visible. Private guide text is available to every authenticated user. Console mail includes full links: never use it with real records. Never log an invitation, recovery link, authorization header or session cookie.
- Restrict access to volunteer, eligibility and interest data. Treat exports, delivery payloads, form attempts, audit logs and backup files as sensitive. Encrypt storage, control retention and test recovery. Backup CSV attachments are not encrypted by the app. Do not configure mailbox delivery by default.
- Keep provider endpoints, API keys and mappings server-side. The owner helper is a field-name generator only. Never paste actual credentials, messages or recipient records into it. Choose a trusted service and confirm it is authorized to process these data. Rehearse location imports and email configuration with fictional records before opening enrollment.
- Remove the setup token after the first claim. Require [administrator two-factor authentication](docs/two-factor.md) before accepting personal data. Store the encryption key separately from database backups and keep recovery codes offline.
- Verify [retention and removal](docs/operating.md#retention-and-removal) before enabling deletion. A removed profile must not undo an email suppression or SMS STOP. Restrict access to those remaining identifiers and to backups, printouts and external copies.
- Disable unused jobs and transports. Keep secrets in server-side configuration, use distinct values per environment and rotate any suspected exposure. Removing a file from the last commit does not remove it from history.

Run the checks in [CONTRIBUTING.md](CONTRIBUTING.md) before each source release. Pattern checks are not a security audit or a substitute for reading changes and reviewing permissions.
