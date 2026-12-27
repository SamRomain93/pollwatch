# Run PollWatcher on your infrastructure

A county can launch its own instance without asking the maintainers for an account, API key or database. Use one application and one database per organization and election time zone. No shared directory, phone-home service or common tenant is required.

## Choose a path

- **New server and a domain:** [start the guided Docker installation](installation.md#quick-start-on-your-own-server). It includes a database, TLS proxy and locally generated settings. You control DNS, the server and backups.
- **Managed platform:** deploy the supplied [Dockerfile](../Dockerfile) or use the [native Node commands](installation.md#native-node-and-postgresql). Bring a dedicated PostgreSQL database. Any host satisfying the contract below can be used; the Vercel and Supabase instructions are just one example.
- **Try it first:** open `public/demo.html` offline for a fictional walkthrough, or use [loopback Compose](installation.md#docker-compose-loopback-https). Neither is a public deployment.

A static file host, edge-only runtime, SQLite database or transaction-only PostgreSQL proxy cannot run the full app. Use a Node server and a direct connection or session pool. No background worker is needed to create a schedule.

## Build once, supply secrets at runtime

1. Start with the clean source ZIP or a private copy of the template. Choose a single IANA time zone, for example `America/Chicago`. Set `NEXT_PUBLIC_TIME_ZONE` **both at build time and at runtime**. Rebuild if a public build variable changes. Never put secrets in a public variable or Docker build argument.
2. Build on Node 24 with `npm ci --ignore-scripts` and `npm run build`. Run `npm run start` behind the host's private TLS ingress. For an OCI build instead:

   ```sh
   docker build --build-arg NEXT_PUBLIC_TIME_ZONE=America/Chicago -t pollwatcher:local .
   ```

   The image starts `node server.js` as a non-root user, listens on port 3000 by default and includes the static files and migration journal. Route the internal port through your proxy, not a second public listener. Do not replace the image command with `npm start` or mount an empty directory over `/app`. Run administrative CLI tools from matching source, not the minimal image.
3. Supply the [server settings](installation.md#native-node-and-postgresql) through your host's secret manager. Set `SITE_URL` to the exact HTTPS origin, `DATABASE_URL` to a **new dedicated** PostgreSQL 17 database, `SETUP_TOKEN` to a fresh random value, and configure [administrator MFA](two-factor.md). Persist the MFA encryption key independently of app releases. Leave `POLLWATCHER_DEPLOYMENT` unset outside the documented Marketplace setup. Do not set `DATABASE_SSL=disable` on a remote connection. Budget for every instance and its pools; start with one replica.
4. Make the proxy authoritative for the browser host, scheme and client IP. Replace forwarded headers and strip untrusted `X-Real-IP` and `X-Vercel-Forwarded-For`. Preserve cookies and allow the UI's request sizes. Verify HTTPS and `/install` from a browser. A successful HTTP response alone does not prove readiness. On an empty database the installer should offer **Create the first owner**.
5. Claim the owner, complete MFA, remove `SETUP_TOKEN`, restart, then sign in and check `/admin/health`. Create a closed election and preview shifts before publishing them. Verify the public identity, local times, policy and sign-in flow from a private browser. Complete [email setup](email.md) before opening self-service registration. [SMS](delivery.md#optional-shift-sms) is optional and separately consented.
6. Configure your scheduler only if using the [optional jobs](operating.md), and your own monitoring, backups and restore tests. Test [upgrades](upgrading.md) on an isolated restore. Do not point previews or contributor branches at production data, provider keys or the live database. Keep public deployment files, logs and repository settings separate from your operational records.

## What to share

Share only the unmodified release archive or the upstream project link once it is accessible to the recipient. Never forward an installed folder, setup token, `.env` file, custom database, deployment console link or export. An independent install starts empty and can replace the app's displayed identity without editing source. Retain the MIT notice in distributed copies.
