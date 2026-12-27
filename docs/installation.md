# Install PollWatcher

You need Node.js 24 (or Docker Compose), a new dedicated PostgreSQL 17 database, and a browser. No hosted account, central service, mail provider, sample election or command-line owner creation is required. Do not reuse a database that serves another project. Initial migrations change privileges in the `public` schema.

## Quick start on your own server

For a **new site**, open [START-HERE.html](../START-HERE.html) in a browser from your extracted ZIP. Nothing is transmitted by that page. The self-hosted path needs a dedicated Linux host with Docker Compose 2.24.4 or later, OpenSSL, the standard time zone database and network access for container images, packages and certificate issuance. Use a private account in the Docker group or an equivalent deployment account. Run these commands in the extracted source directory, **not** in a public web root. Use a clean shell with the host's local Docker context. Do not expose the database or the app container directly.

1. Set the domain's DNS records to point directly at the host and allow inbound TCP 80 and 443. Confirm the host answers for all A and AAAA records. Leave the ports free for the proxy. Check the **election** time zone, not just the installer's computer time. Do not change time zones after creating shifts.
2. Run the command from the guide: `sh scripts/launch.sh launch HOST TIME_ZONE`, substituting the actual bare DNS name and IANA zone. This generates `.env.live` with new keys, a project name and MFA enabled, then builds the application. The HTTPS proxy obtains a public certificate. No users, example sites or volunteers are imported. For an offline configuration check instead, use `prepare HOST TIME_ZONE` in place of `launch HOST TIME_ZONE`, then `sh scripts/launch.sh check`. Check verifies Compose configuration only.
3. Open `https://HOST/install` after HTTPS is available. In a private terminal run `sh scripts/launch.sh token`. The script refuses to print it to a pipe or redirected output. Keep it out of chat, logs and links. Complete the owner form, enroll the authenticator and store recovery codes separately. Run `sh scripts/launch.sh finish` to verify the completed claim, remove the token and reload the app. Check `/admin/health`.
4. Back up `.env.live` and the database separately in restricted storage. Never regenerate the project name, password or MFA key. Use `sh scripts/launch.sh start` to resume after a failed build or apply settings, not another launch. Do not use the local-only Compose commands below to manage a public deployment. To inspect status use `docker compose --env-file .env.live -p PROJECT -f compose.yaml -f compose.live.yaml ps`, replacing PROJECT with the `PW_PROJECT` value. Never share rendered Compose output or delete the volumes.
5. Create a schedule at `/admin/setup`. To accept volunteers, set `EMAIL_PROVIDER`, a verified `EMAIL_FROM` and the matching server-only [provider settings](email.md) in `.env.live`, replacing the console selection. Start again, check health, and test an actual activation with an authorized test inbox. Do not paste service credentials into the public contact fields. The Compose app service forwards the optional mail, SMS and callback settings from that file. Configure [scheduled jobs](operating.md) separately. No external scheduler or automatic backups are installed.

## 1. Choose where to run it

For other platforms, see the [host and container contract](hosting.md).

### Native Node and PostgreSQL

1. Create a **new, empty** PostgreSQL database. Include its explicit database name in the connection URL. Use a database role that can create schemas and own application tables. Use a direct connection or a session pooler, not a transaction pooler.
2. Set these values privately in `.env.local` or the server environment:

   | Variable | Meaning |
   | --- | --- |
   | `DATABASE_URL` | PostgreSQL connection URI for the dedicated database, including its name. Percent-encode URI credentials. No URL options are needed; only `application_name` and `connect_timeout` are accepted. |
   | `DATABASE_SSL` | Leave unset for certificate verification. `disable` is allowed only for a database on `localhost`, `127.0.0.1`, or `::1`. |
   | `DATABASE_CA_CERT` | Optional PEM CA when the database certificate is not signed by a system-trusted root. Never disable verification for a remote database. |
   | `DATABASE_POOL_MAX` | Optional application pool size, defaults to `5`. The installer uses a separate pool of up to two connections. |
   | `SITE_URL` | Exact browser origin, including a non-default port, such as `https://localhost:8443`. No path, query, credentials or fragment. Development alone also allows plain HTTP on loopback. |
   | `NEXT_PUBLIC_TIME_ZONE` | Set an IANA zone for the election at build time and runtime. Keep the existing value for upgrades. |
   | `SETUP_TOKEN` | Private random one-time setup credential. Generate with `openssl rand -hex 32`. Use 43–128 URL-safe characters and don't commit it, put it in a URL, or send it through chat. |
   | `DATABASE_ALLOW_UPGRADE` | Leave unset on a fresh installation. See [upgrades](#upgrades) about the limited use of `1`. |

3. Build and start. For production, first route the configured HTTPS origin to the loopback listener through a trusted TLS reverse proxy. Preserve the browser's `Host` (or `X-Forwarded-Host`), and replace any client-supplied forwarded headers at the proxy. Do not expose the HTTP listener directly. Self-signed/local TLS needs a locally trusted CA; plain HTTP is not supported for the production installer and normal production sessions use a Secure cookie.

   ```sh
   npm ci --ignore-scripts
   npm run build
   npm run start -- --hostname 127.0.0.1 --port 3000
   ```

   Only for local development, set `SITE_URL=http://127.0.0.1:3000`, bind to loopback, and run `npm run dev -- --hostname 127.0.0.1 --port 3000` instead. Use that exact hostname in your browser.

### Docker Compose (loopback HTTPS)

1. Set `POSTGRES_PASSWORD` to a new URL-safe secret and `SETUP_TOKEN` to a different one. Use `openssl rand -hex 32` for each. Store both in your shell environment or a private, ignored Compose `.env` file (not Docker build arguments). Do not copy a sample database connection into the file; Compose constructs its own `DATABASE_URL`.
2. Run `docker compose up --build -d`. The app and database share private loopback; Compose does not publish PostgreSQL or the raw app server. The default proxy publishes only TCP 8443 on host loopback. It does not request a public certificate.
3. Copy the **public CA certificate** of this particular local Caddy instance with `docker compose cp proxy:/data/caddy/pki/authorities/local/root.crt ./pollwatcher-local-root.crt`. If the file is not ready yet, check `docker compose logs proxy`. Trust the CA in your OS/browser for this local instance. Do not copy its private key or disable browser validation. Open `https://localhost:8443/install`. On systems that resolve `localhost` to IPv6 first, make sure your browser can reach `localhost` over IPv4.
4. After setup, remove `SETUP_TOKEN` from Compose settings and run `docker compose up -d app` to recreate the app with the secret unset. Keep `db-data`; `docker compose down -v` deletes the database and the local CA. Remove the trusted CA when no longer using the local instance.

Compose accepts the public `NEXT_PUBLIC_ORG_NAME`, `NEXT_PUBLIC_JURISDICTION`, `NEXT_PUBLIC_ORG_STATE`, `NEXT_PUBLIC_ORG_EMAIL`, `NEXT_PUBLIC_ORG_PHONE`, `NEXT_PUBLIC_TIME_ZONE`, `NEXT_PUBLIC_PRECINCT_URL` and `NEXT_PUBLIC_ELIGIBILITY` settings as build arguments. Rebuild for changes. The app service reads the server-only mail, SMS, callback and scheduler settings in [.env.example](../.env.example) at runtime. For loopback Compose use an untracked `.env` or managed secrets. For the public launcher use `.env.live` and `sh scripts/launch.sh start` from the same folder. Keep files private (mode 600), single-quote literal JSON values and never post the rendered Compose configuration. The public launcher ignores inherited provider settings; installing the app does not send mail or schedule jobs. See [Email setup](email.md).

### Vercel with Supabase

In the offline guide select **Hosted setup**. It can prepare a Deploy Button for your public source URL or guide a private import. Generating a token is separate from the URL. Treat the displayed token like a temporary password. Save it before leaving the page. One button starts a guided import. You authorize the new project and supply your own setup token. You don't need a pre-existing database URI or domain for the supported Marketplace configuration.

1. For the optional Deploy Button, use a public, reviewed source-only repository that Vercel can clone. Never expose an operating repository or database. For private source, use your authorized Vercel Git import instead. Generate the button link locally:

   ```sh
   node scripts/vercel-deploy-url.mjs https://github.com/YOUR-ORG/YOUR-REPO
   ```

   This prints a link inviting Vercel to clone the repository and offer the Supabase storage integration. It does not access an account, create a project, or change any settings. You can also import the repository in Vercel and provision/attach Supabase separately if the integration option is unavailable.
2. Review the repository and team. Select a **new, dedicated** Supabase project. Enter `supabase-session` for `POLLWATCHER_DEPLOYMENT` and a fresh private `SETUP_TOKEN` (64 random hex characters). Set `NEXT_PUBLIC_TIME_ZONE` to the selected election time zone before building. Use production-only server settings. Leave `DATABASE_URL` and `DATABASE_SSL` unset. Never authorize access to an existing operational database. Startup can initialize the new database as soon as the app runs.
3. On Vercel production only, this mode uses [Marketplace variables](https://supabase.com/docs/guides/integrations/vercel-marketplace) with their default names: `SUPABASE_PROJECT_REF` matching `SUPABASE_URL`, `POSTGRES_POOLER_HOST`, `POSTGRES_PASSWORD` and `POSTGRES_DATABASE` (`postgres`). It uses the shared [session pooler](https://supabase.com/docs/guides/database/connecting-to-postgres) on port 5432 with verified TLS, never the transaction URI or an API key. Open `/install` on the HTTPS domain from [VERCEL_PROJECT_PRODUCTION_URL](https://vercel.com/docs/environment-variables/system-environment-variables), not the rotating deployment URL. You may override this origin with `SITE_URL` for a specific custom domain.
4. After claiming ownership, **keep** `POLLWATCHER_DEPLOYMENT`, remove `SETUP_TOKEN` and redeploy. Verify the origin before invitations. Never share a database or secrets with independently deployed previews. Even though automatic binding is disabled on previews, restrict the integration and secrets to production. No scheduled jobs are installed.

**Manual alternative:** If a variable is unavailable, your integration is passwordless, or the database uses a different host or name, remove `POLLWATCHER_DEPLOYMENT` and use the native server settings above. Supply `SITE_URL` and a dedicated `DATABASE_URL` from **Connect** (session pooler or reachable direct PostgreSQL). Remove provider parameters such as `sslmode` and `pgbouncer`; set `DATABASE_CA_CERT` to the official CA if needed. Never disable verification. Redeploy. Do not combine the two connection modes. Local CLI tools need explicit settings for the intended target, not a copied hosting environment.

### Recovery without email

The default Docker install cannot deliver mail. Configure and test a provider before recruiting. For a separate administrator account that shares an email with a volunteer, select **Reset my separate administrator account** on the reset form.

If email is unavailable, a trusted database operator can reset an active administrator from the matching source release. Stop the app and scheduled jobs, confirm the database and backup, and supply a new password using a one-time private `ADMIN_PASSWORD` environment variable (at least 12 characters excluding outer spaces, including a letter A-Z or a-z and a digit, at most 72 UTF-8 bytes). Do not put it in a command line or configuration file. Run `npm run admin:recover -- --username demo-admin` using the exact account name, unset the variable and restart. This resets only that account, revokes sessions and outstanding links, and preserves roles, scopes, two-factor enrollment and recovery codes. It does not bypass two-factor or unlock a disabled account. Do not use `admin:create` for recovery: it can change existing roles.

## 2. Claim the first owner and verify

- [ ] Start against the dedicated database and wait for the app to be ready. Runtime startup, not `next build`, applies the complete bundled Drizzle journal to an empty database. Do **not** precede a fresh browser install with `npm run db:migrate`, the CLI account tools or a demo seed.
- [ ] Visit `/install` in a signed-out browser. Enter the private setup token and the public committee name, county, two-letter state or region code and public contact email. Use a group mailbox and double-check the time zone. Choose an owner username and a password of at least 12 characters excluding outer spaces, including a letter A-Z or a-z and a digit (at most 72 UTF-8 bytes). New passwords for invitations, activation and resets follow the same rule. Existing logins are unaffected. The optional owner email is a recovery address, not an invitation; nothing is sent.
- [ ] If [administrator two-factor authentication](two-factor.md) is required, complete enrollment and store the recovery codes separately. The Compose template passes `ADMIN_MFA_REQUIRED` and `ADMIN_MFA_ENCRYPTION_KEY` only at runtime. Preserve the encryption key even if new enrollment is later disabled.
- [ ] Open **Admin → Setup** and confirm **Admin → Installation health** (`/admin/health`) says **Verified** and shows the current migration count. An existing account or a completed claim blocks new browser ownership; the installer never changes credentials or roles on an existing account.
- [ ] Remove `SETUP_TOKEN` from server settings and recreate/restart/redeploy. Reopen `/install` while signed out and verify it no longer offers an owner form. In health, verify the token is not set and upgrade permission is disabled.
- [ ] Create and review an election before opening enrollment. Configure and test any intentional mail delivery independently, review wording and privacy, and arrange backups before collecting real data.

## Upgrades

Use a **separate, reviewed candidate database** restored from a backup; verify its identity and expected records before exposing it to the new app. Stop other writers to the candidate during an upgrade. Set `DATABASE_ALLOW_UPGRADE=1` there for the first startup with the new build. It applies only the missing journal suffix after matching the recorded timestamps and SQL SHA-256 hashes in order. An already current tracked database needs no override and is not rewritten. The upgrade permission also allows recognizing an older, untracked installation only if its ledger is an exact non-empty prefix from this source distribution and its public tables and views match that prefix; this never enables ownership claims on that database. Existing sign-in and recovery paths remain in effect. Remove the override after verification.

If startup refuses, check the database server version first (`SHOW server_version;`). Use PostgreSQL 17. Older releases cannot use a new enum label in the same transaction that creates its type, which the fresh installation requires. See [PostgreSQL 17 release notes](https://www.postgresql.org/docs/17/release-17.html).

If startup refuses, don't drop data, rewrite migration history, or point the app at a different database to bypass the check. `blocked` means a nonempty unrecognized target or inconsistent history; `upgrade-required` means a matching candidate needs explicit permission; `invalid-release` means the packaged journal or SQL is missing or invalid; `unavailable` includes connection, permission and migration failures. Check the deployment configuration and rehearse locally on the candidate. Restore from backup if necessary. A build or a Vercel deployment alone does not demonstrate that runtime bootstrap, TLS, session cookies, or migrations work.
