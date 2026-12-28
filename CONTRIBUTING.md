# Contributing to PollWatcher

Start with the [local setup](README.md). Use a short branch and submit a focused change with tests, a description of observable behavior and how you checked it. Use synthetic examples and reserved addresses. Do not include local data, names, contacts, vendor credentials, private procedures or screenshots of running sites. See [SECURITY.md](SECURITY.md) for confidential reports.

## Your first pull request

1. For a new feature or change to the data model, open an issue first. For a small fix, start with a regression test. Do not include real data or confidential reports. See [support](SUPPORT.md) and the [code of conduct](CODE_OF_CONDUCT.md).
2. Fork the source repository, clone your fork, and create a short branch from current `main`. Template copies are for independent deployments, not upstream pull requests. If contributing to a private copy without forking rights, ask its maintainer for a branch or a patch handoff.
3. Make one focused change. Any IDE or assistant is fine. [AGENTS.md](AGENTS.md) is a shared map, not a tool requirement. Review every line, including generated code and dependency changes. Use only material you may contribute under MIT.
4. Run the checks below. Open a pull request against `main` describing the user impact, tests, upgrade steps, rollback and any remaining limitations. Attach only synthetic examples. Never attach an installed folder or a raw environment report.
5. Maintainers: reproduce the issue, inspect the full diff and workflow changes, and re-run checks without secrets before merging. Review database and consent changes with another maintainer where possible. Use a squash merge, credit contributors and update the change log. Do not run unreviewed code on a live host, in a privileged workflow or with production credentials.

## Test locally

Work in a clean source checkout without local environment files. Install Node.js 24, OpenSSL 3 or later and PostgreSQL 17 server and client tools, including `initdb`, `pg_ctl`, `createdb`, `psql`, `pg_dump` and `pg_restore`. Run as a non-root user.

```sh
npm ci --ignore-scripts
npm run release:verify
```

For a fast test, `npm test` runs the unit suite but skips native tests unless the expected isolated cluster is available. Use `npm run db:drill -- --tests` for the full native suite. It creates and stops its own disposable loopback cluster, not a server selected by a shell variable. Never run tests against an operational database. Keep example data fictional and mock deliveries. `npm run typecheck` generates the Next.js route types itself, so it works before the first build.

`npm run release:verify -- --offline` skips the advisory request. Complete `npm audit --package-lock-only --audit-level=high` separately before a release. The default release gate checks the source, lint, invariants, migrations, email configuration, full native suite, upgrade, backup and restore, build, types and dependency advisories. Review accessibility, role boundaries, mobile forms, notifications and [upgrade steps](docs/upgrading.md) separately. No provider login or hosted runner is required. The Linux workflow uses PostgreSQL 17, installing the official packages on the hosted runner if necessary. Keep the matching server and client binaries first on your local `PATH`. PostgreSQL 16 does not support a required step of the fresh migration transaction.

## Maintaining releases

- `npm run deps:refresh` updates compatible lockfile entries, installs without lifecycle hooks and runs the gates on a clean disposable branch. Inspect the lockfile diff and update pinned dependencies deliberately. Do not auto-merge dependency changes. An example opt-in schedule is in `docs/automation/dependabot.yml`; the included GitHub workflow tests public pull requests against `main` and can be run manually. Private copies require manual runs. The Docker job is manual on `main` only. No workflow publishes a release or deploys the application.
- Update the package and lockfile versions together and document behavior changes and migration requirements in `CHANGELOG.md`. Check that the new source has no private overlays. From a clean reviewed commit run `npm run release:pack`. Verify the resulting archive in a second clean directory. This does not tag, push, deploy or publish.

## Design and review requirements

- Keep `src/app/admin` behind the data access and capability layers. Do not import the database directly there. Test both allowed and denied roles, including a captain with limited scope. Never cache an authenticated page across users.
- Keep interest, registration, official designation and a shift claim separate. Review [the consent contract](docs/interest-list.md). Exercise open and closed enrollment and confirm existing accounts can still sign in. Verify any export with fictitious values.
- For a schema change, generate and review a **new** migration with `npm run db:generate`. Include the snapshot and journal, RLS for every new table and applicable privilege revocations. Apply the migration to a fresh local database and verify a repeat migration is safe. Do not use schema push against existing data.
- Keep examples fictional. Run `npm run check:release` from the proposed source tree and inspect the actual tracked diff, not just your working folder. The check inspects tracked paths in a Git checkout or a clean source extraction otherwise. The release check intentionally requires the stock demo profile. Private operator configuration is not a release.
- Contributions are submitted under the [MIT License](LICENSE). Include attribution and license notices for third-party material you have the right to distribute. Do not submit branding or training content without permission.
