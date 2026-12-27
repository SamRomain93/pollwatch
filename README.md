# PollWatcher

**Self-hosted scheduling for poll watchers.** Build a county's election calendar, assign volunteers to sites, fill cancellations and print day-of coverage lists. Each local committee runs its own site with its own branding, policies, delivery providers and PostgreSQL database.

[Start here](#open-this-first) · [Hosting](docs/hosting.md) · [Email](docs/email.md) · [SMS](docs/delivery.md#optional-shift-sms) · [Contribute](CONTRIBUTING.md) · [MIT license](LICENSE)

No central account, campaign platform, map service or coding assistant is required. Use the browser to set up the organization and create the first schedule. Keep registration closed until you have verified your own rules and email delivery.

**This coordinates people, not votes.** A shift is not an official designation, credential or finding of eligibility. The organization must verify its jurisdiction’s rules and filing deadlines.

## Open this first

**Unzip the clean source, then double-click [START-HERE.html](START-HERE.html).** It runs offline. Pick your own server or hosted setup, confirm the election time zone, and follow the three steps. No central account, preloaded contacts, starter county or demo database. To share this app with another organization, pass on the untouched ZIP, never your installed folder.

- **Your server:** point a hostname to a fresh Docker host. The guide prepares one launch command. It generates private settings on the server and brings up PostgreSQL, the app and HTTPS. The default Compose file alone stays local.
- **Hosted:** import your clean repository into your own Vercel account with a new Supabase project. The guide can generate the import link and a separate private setup token without a command line. You authorize provisioning yourself.
- **Owner:** claim the site at `/install`. Supply a public committee name, county, state and inbox separately from your private login. Build a closed election immediately. Review local notices and test activation mail before opening registration.

## Share with another committee

- **For organizers:** download the versioned ZIP from Releases or obtain the unmodified ZIP from the maintainer. On GitHub, **Code → Download ZIP** also gives the current branch. Extract the whole archive before opening the guide; clicking an HTML file on GitHub shows source, not the working guide.
- **For your own installation:** on GitHub, use **Use this template → Create a new repository** when available. Choose a private repository, copy the default branch only and connect your own host. No GitHub account? Extract the clean source on any [compatible host](docs/hosting.md). Never reuse the sender's database or credentials.
- **For developers:** fork instead of copying a template to send improvements upstream. Read the [contribution guide](CONTRIBUTING.md) and [tool-neutral project notes](AGENTS.md).

## Try it without installing

Open [public/demo.html](public/demo.html) in a browser. This self-contained, fictional exercise does not create accounts or contact volunteers. It is separate from the working app.

## Start an installation

Choose one [installation path](docs/installation.md):

- **Docker Compose:** includes the app, PostgreSQL and a loopback HTTPS proxy. Follow the [local certificate steps](docs/installation.md#docker-compose-loopback-https).
- **Vercel and Supabase:** generate a [Deploy Button for your own repository](docs/installation.md#vercel-with-supabase). The optional Marketplace mode reads the new project's session pool and production domain automatically. You still authorize provisioning, supply a private setup token and claim the owner account.
- **Native:** use Node 24 and PostgreSQL 17. For a local trial with local `createdb` access, run the following in a clean copy. Use a **new** database. If `createdb` fails, stop rather than connecting to a database you did not create.

```sh
npm ci --ignore-scripts
createdb -h localhost pollwatch_demo
npm run setup
```

The optional local profile wizard writes a private `.env.local` and generates a one-time setup token. It never overwrites an existing file. Check the database, election time zone and site origin in that file and any overriding shell settings. Do not put a provider key in an interactive prompt. Then:

```sh
npm run email:check
npm run dev -- --hostname 127.0.0.1 --port 3000
```

For this local trial open [the installer](http://127.0.0.1:3000/install). On other hosts visit `/install` at your exact HTTPS origin. On a fresh database the server initializes the schema. **Do not run migrations, seed data or create accounts first.** Enter the private setup token and public organization details, choose a username and password, and enroll the authenticator if required. Remove `SETUP_TOKEN`, restart the app and check **Admin → Setup checklist**. Never share credentials or commit settings. For an existing standalone installation, follow [Upgrading](docs/upgrading.md) instead.

## Set up an election

1. **Brand & messages:** set your name, logo, favicon, colors, contact details, terminology, training and message text. [Branding](docs/branding.md) explains the difference between a displayed domain and the trusted sign-in origin. Enable [administrator two-factor authentication](docs/two-factor.md).
2. **Registration & privacy:** start from minimal, statewide or local settings. Define your notices, questions and eligibility. Check retention and keep collection closed during setup. The [interest list](docs/interest-list.md) is separate from registration. Neither opens until reviewed and enabled.
3. **Import an election:** choose dates and shifts. Enter sites by hand, paste rows with headings or upload a CSV. Keep ZIP and precinct columns as text. Try this fictional row:

```csv
name,street,city,state,zip,precincts,slug
Example Hall,1 Fictional Way,Sample City,ZZ,00000,001 002,example-hall
```

4. Review sites and shifts, then save with sign-ups closed. In [Schedules & sites](docs/scheduling.md), reuse sites, add map coordinates, change hours, close holidays or weekends, set capacities and deadlines, or duplicate an election. Review the assignment impact before applying edits.
5. **Connect an email service:** use the mapping guide in setup, then add credentials privately on the server. [Email setup](docs/email.md) covers authenticated SMTP, provider presets, custom HTTPS requests, OAuth and signed adapters. `npm run email:check` does not send. A successful configuration check is not a delivery test. Test activation, recovery, notifications and opt-outs in a separate environment with fictional data. Local console previews are not a production mail service.
6. Review [policy and designation exports](docs/policy.md), verify privacy, test account access by role and rehearse a [full restore](docs/upgrading.md). When ready, open registration and the intended election. Check `/register` and `/polling-locations` while signed out.

## Run the operation

- [Crew](docs/crew.md): import contacts with documented consent, invite, track availability, training, approval, credentials and attendance. An invitation is not proof of eligibility or permission to text.
- [Staffing](docs/staffing.md): sign-ups, backups, cancellations, waitlists and replacement rules.
- [Command center](docs/command.md): coverage, gaps, map, replacement coordination, emergency printing and comparisons.
- [Delivery and optional SMS](docs/delivery.md), [scoped REST, calendar downloads and webhooks](docs/integrations.md). Some providers require a relay. No jobs are scheduled automatically.
- [Operating guide](docs/operating.md): file imports, reminders, data deletion and backup boundaries. One time zone per installation, English UI, US contact formats. Use separate deployments where local clocks differ. Templates are not a state-by-state legal determination.

## Development and release

Read [SECURITY.md](SECURITY.md), [CONTRIBUTING.md](CONTRIBUTING.md) and [the change log](CHANGELOG.md). Use a clean copy without environment files for `npm run release:verify`. The database drill creates disposable local data, not a backup of your installation.

Built with Next.js, React, TypeScript, Tailwind, PostgreSQL and Drizzle.

## License

Copyright © 2026 Sam Romain and PollWatcher contributors. The [MIT License](LICENSE) permits use, modification, redistribution and commercial use. Keep the copyright and permission notices in copies or substantial portions. No public-facing credit or shared branding is required. Dependencies have their own licenses. No official endorsement is implied.
