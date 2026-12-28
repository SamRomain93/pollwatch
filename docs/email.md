# Connect an email service

One installation uses one transactional transport. Registration, password reset, administrator invitations, shift notices and scheduled email use the same sender. The interest list does not send email. Application suppressions remain in force when switching transports, but provider lists, bounce history and pending provider jobs do not move with you.

## Start here

1. In **Admin → Setup → Connect an email service**, choose the service for tailored instructions. This is a configuration helper, not a credential store. It never saves your key, selects a production service by itself or sends a message. You can also do this before creating an owner with `npm run setup`.
2. In private **server** settings, set `EMAIL_PROVIDER`, `EMAIL_FROM` (a verified bare mailbox, required on every live transport) and the credential named below. Verify your sending domain and the provider's required DNS records. Configure the same settings for the web server and mail jobs. Do not prefix private variables with `NEXT_PUBLIC_`.
3. Run `npm run email:check` with the intended settings. This is a dry run: no database, network call or credential check against a remote service. It cannot verify that a sender is approved or that an API will accept these fields. Restart the server or redeploy after changing settings.
4. **Optional real send:** After applying the database migrations, run `npm run email:check -- --send you@example.test` with the same private `DATABASE_URL` as the app. Replace the example with a single mailbox you control. This submits one test, with one attempt, no account links and no attachments. The database is required for the suppression check. Confirm receipt, From and Reply-To in that mailbox. Before opening enrollment, test activation, recovery and reminders with synthetic records in a separate installation.

**Confirmation failures:** A new installation sends a generic service notice to the server’s `EMAIL_REPLY_TO`, or `EMAIL_FROM` if no reply mailbox is set. Use a monitored inbox. The notice includes no volunteer details or provider response. To receive detailed alerts with volunteer names and email addresses, set `CONFIRMATION_ALERT_EMAIL` on the server to one restricted organizer mailbox. For compatibility, an existing deployment’s explicit, non-example `NEXT_PUBLIC_ORG_EMAIL` continues to receive detailed alerts unless the private alert address is set. A public Branding edit never changes this route. Missing or malformed destinations and the shipped sample address are not used. Check the mode under **Installation health**. Alerts are limited to one attempt an hour and use the same mail service, so an outage can prevent them from arriving.

For development only, `EMAIL_PROVIDER=console` logs complete messages, including account links. Use made-up data on loopback. Deployed builds and remote site URLs do not permit console delivery. A key alone does not turn on delivery. There is no fallback to another service.

In the owner's **Branding** page (`/admin/brand`), the saved organization name is the From display name in the app, and the saved public contact email is the default Reply-To. Set `EMAIL_REPLY_TO` to use a different monitored reply mailbox. The public contact setting does not change the verified sending address, message recipients, administrative alert destinations or account links. Set confirmation and reminder copy in the same Branding page. The standalone CLI uses deployment defaults rather than the app's saved Branding settings; the dry check does not load them.

## SMTP submission

If your service offers authenticated SMTP, you can use it without a vendor plugin. Choose SMTP credentials, not a personal mailbox password. Store the following in your host’s secret settings; leave this file and source control free of credentials. Replace the example host and sender. Use a verified sender and a monitored reply mailbox.

```dotenv
EMAIL_PROVIDER=smtp
EMAIL_FROM=sender@example.test
EMAIL_REPLY_TO=team@example.test
SMTP_HOST=smtp.example.test
SMTP_PORT=587
SMTP_USER=
SMTP_PASSWORD=
```

Supply both username and password. Port 465 uses implicit TLS. All other ports, including the default 587, require STARTTLS with certificate verification. Use the server’s DNS name. Allow outbound connections to that port. No anonymous or plaintext fallback. The transport submits one recipient per message with plain text, HTML and optional attachments. It makes one attempt. If acceptance is uncertain, check the provider before retrying.

SMTP acceptance does not establish inbox delivery. The receipt for this transport is the full RFC Message-ID, including angle brackets. Use [delivery callbacks](delivery.md) only if your relay can match that ID and normalized recipient. Otherwise retain provider-side suppression and monitor bounces independently. SMTP services offering only OAuth need a bridge or a supported HTTPS API.

## Presets

Choose **one** provider. No URL or payload mapping is needed for these presets:

- `campaign-commander`: `CAMPAIGN_COMMANDER_TRANSACTIONAL_KEY`.
- `resend`: `RESEND_API_KEY`.
- `sendgrid`: `EMAIL_API_KEY` with [Mail Send](https://www.twilio.com/docs/sendgrid/api-reference/mail-send/mail-send) permission.
- `postmark`: `EMAIL_API_KEY` containing the [server token](https://postmarkapp.com/developer/api/email-api), not an account token.
- `brevo`: `EMAIL_API_KEY` for the [transactional email API](https://developers.brevo.com/reference/send-transac-email).
- `mailgun`: `EMAIL_API_KEY`, `MAILGUN_DOMAIN` (domain only) and `MAILGUN_REGION` (`us` by default, or `eu`). Uses the [HTTP API](https://documentation.mailgun.com/docs/mailgun/user-manual/sending-messages/send-http).

For example, change these lines in **your private** `.env.local`, then supply a key privately. The sample intentionally leaves it empty:

```dotenv
EMAIL_PROVIDER=postmark
EMAIL_FROM=notices@example.test
EMAIL_REPLY_TO=team@example.test
EMAIL_API_KEY=
```

## Other HTTPS APIs

Choose `api`. Set `EMAIL_API_URL` to a trusted, final HTTPS send endpoint and `EMAIL_API_KEY` to a key scoped to send only. Use an endpoint that you have verified is authorized to receive these messages. Never put credentials in a URL. The connector sends POST requests, verifies TLS and refuses redirects. Mapping, URL and keys are configured by the host, not supplied by the signup form.

```dotenv
EMAIL_PROVIDER=api
EMAIL_FROM=notices@example.test
EMAIL_REPLY_TO=team@example.test
EMAIL_API_URL=https://mail.example.test/send
EMAIL_API_KEY=
EMAIL_API_CONFIG=
```

**For a relay you control**, leave `EMAIL_API_CONFIG` empty. It receives an Authorization header with the Bearer scheme and the key. The JSON object contains `fromEmail`, `fromName`, `replyTo`, `to`, `toName` (empty if unknown), `subject`, `text` and `html`. If present, `attachments` is an array of `{filename, content, type}` with base64 content. Return a 2xx response only on acceptance. For an optional receipt, set the config to `{"idPath":"id"}` and return a JSON `id`.

**To use an existing service**, open **Map custom API fields** in the owner guide. Match the format, authentication and field names to the service documentation. For example, type `sender.email` for a nested address and `recipients.0.email` for the first recipient in an array. Choose a combined `Name <email>` or separate sender fields. Clear unused fields. Copy the generated JSON into `EMAIL_API_CONFIG` in private server settings, not the source. Only enter field names in the helper. It cannot fetch credentials or inspect your provider.

### Copyable examples

Set only **one** mapping. In a host's value editor paste the bare one-line JSON. In `.env.local` enclose that JSON in single quotes, as below. Replace the field names and acceptance test according to your service. Example values are not vendor defaults.

JSON, a custom key header, a message ID in a nested response, and a required boolean acknowledgement. This example also maps files:

```dotenv
EMAIL_API_CONFIG='{"auth":{"header":"X-Key"},"body":{"sender":{"email":"{{fromEmail}}","name":"{{fromName}}"},"recipients":[{"email":"{{to}}"}],"reply":"{{replyTo}}","subject":"{{subject}}","text":"{{text}}","html":"{{html}}","files":"{{attachments}}"},"attachment":{"name":"{{filename}}","content":"{{base64}}"},"successPath":"accepted","successValue":true,"idPath":"result.0.id"}'
```

URL-encoded form, Basic authentication and an ID in a response header:

```dotenv
EMAIL_API_CONFIG='{"format":"form","auth":{"username":"api"},"body":{"sender":"{{from}}","recipient":"{{to}}","subject":"{{subject}}","text":"{{text}}","html":"{{html}}"},"idHeader":"X-Receipt"}'
```

Multipart form with separate file parts, and a key in a top-level field:

```dotenv
EMAIL_API_CONFIG='{"format":"multipart","auth":{"field":"api_key"},"body":{"from":"{{from}}","to":"{{to}}","subject":"{{subject}}","message":"{{text}}"},"fileField":"file"}'
```

### Mapping rules

- `format` is `json` (default), `form` or `multipart`. Forms take flat strings, numbers and booleans. For JSON you may nest fields and arrays and include fixed values. No script, expression or string interpolation is evaluated.
- Omit `auth` for Bearer authentication. Use `{"header":"X-Key"}` for a raw key, `{"header":"Authorization","prefix":"Token "}` for a different prefix, `{"username":"api"}` for Basic with the key as password, or `{"field":"api_key"}` for an additional top-level body field. Optional `headers` holds fixed header names and values, e.g. `{"X-Version":"2"}`. Never put secrets into the mapping helper.
- Without `body`, forms use the same flat message fields as the default JSON payload, without the `attachments` field. Use `fileField` with `multipart` to include files. URL-encoded forms cannot carry attachments.
- `body` replaces the default payload. Each token is a **whole value**. Map `{{to}}`, `{{subject}}` and at least one of `{{text}}` or `{{html}}`. Also available: `{{toName}}`, `{{from}}` (display name plus mailbox), `{{fromEmail}}`, `{{fromName}}`, `{{replyTo}}` and JSON-only `{{attachments}}` (omitted when not present). Text is inserted once, with JSON or form encoding. Never construct messages by concatenating untrusted data into JSON.
- `attachment` describes each JSON file using `{{filename}}` and `{{base64}}`, optionally `{{mime}}`. For multipart, use `fileField` instead. A send with files fails if the selected mapping would discard them. Leave email backups disabled unless explicitly approved. Attachments can contain sensitive unencrypted data.
- By default, **2xx means accepted, not delivered**. If errors also use 2xx, configure `successPath` and `successValue` together. The type must match; `0` differs from `"0"`. A missing or mismatched acknowledgement reports that acceptance was not confirmed. `idPath` (JSON path with dots and numeric indexes) or `idHeader` is required for generic callback tracking. See [delivery callbacks and suppression](delivery.md). Campaign Commander retains its built-in confirmation polling; other provider IDs are not sent to it.
- Static-key sends may retry network timeouts, 429 and 5xx. Scheduled confirmations, shift reminders and schedule-change notices use one attempt; reconcile ambiguous results in the provider dashboard before sending again. Review outstanding messages and pending confirmation jobs before switching services or resending. Do not log raw requests, API responses or account links.

### OAuth 2.0 refresh-token authentication

Set `EMAIL_PROVIDER=api`, `EMAIL_FROM` and `EMAIL_API_URL` as above, with the actual final HTTPS send URL. Set these additional **server-only** values; the OAuth mode does not use `EMAIL_API_KEY`:

```dotenv
EMAIL_API_CONFIG='{"auth":{"type":"oauth2"},"idPath":"id"}'
EMAIL_OAUTH_TOKEN_URL=https://identity.example.test/oauth/token
EMAIL_OAUTH_CLIENT_ID=
EMAIL_OAUTH_CLIENT_SECRET=
EMAIL_OAUTH_REFRESH_TOKEN=
EMAIL_OAUTH_CLIENT_AUTH=client_secret_basic
```

1. Register a confidential OAuth client with the mail provider and obtain a refresh token using the provider's authorization flow for the sending account. Grant only the mail-send scopes you need. If the provider requires a `scope` on refresh, set `EMAIL_OAUTH_SCOPE` to its space-separated scopes. Omit it otherwise.
2. Use `client_secret_basic` (default, form-encoded client ID and secret in HTTP Basic) or `client_secret_post` (credentials in the form). This app submits `grant_type=refresh_token` and `refresh_token` as a form to the token endpoint, expects a Bearer `access_token`, then supplies it to the send endpoint. Configure the payload and response mapping as above; the sample `id` is an example, not a vendor default.
3. Access tokens are reused in memory until shortly before expiry and refresh is shared between concurrent sends in the same process. A 401 drops the rejected token for the *next* send. Returned replacement refresh tokens are used in that process, not written back to the environment or to a shared store. For multi-process, serverless or restarting installs, use a provider/account with a reusable refresh credential, or place a trusted relay with durable token rotation in front of the provider. Do not use a single-use rotating refresh token directly on such an install.

This is an HTTP send connector, not an OAuth login UI, SMTP XOAUTH2 client, or arbitrary SDK. For providers requiring other protocols, use a trusted bridge. Token and send endpoints validate TLS, reject redirects and each use a 10-second deadline. No automatic second send request is made by this mode.

### HMAC-signed HTTPS relay

Set `EMAIL_PROVIDER=api`, `EMAIL_FROM`, `EMAIL_API_URL` and:

```dotenv
EMAIL_API_CONFIG='{"auth":{"type":"hmac"},"idPath":"id"}'
EMAIL_API_SIGNING_SECRET=
```

Provision the same high-entropy secret (for example, a random 32-byte value represented as 64 hex characters, used as literal text) in the app and relay. Do not set `EMAIL_API_KEY` for this mode. The connector supports JSON and URL-encoded forms, not multipart. The relay receives a `POST` with `X-PW-Timestamp` (10 decimal Unix seconds) and `X-PW-Signature` (`v1=` plus lowercase hex HMAC-SHA-256). The MAC input is the ASCII prefix `pw-mail-send-v1.` plus the timestamp plus `.` plus the **exact HTTP request body bytes**, without a newline or reserialization. Keep this secret unique to the relay endpoint. Configure the relay to reject timestamps outside ±300 seconds, compare MACs in constant time before parsing, and deduplicate authenticated requests (or use a provider-side idempotency record) before forwarding. Its `2xx` should mean accepted; return a stable `id` if using the sample mapping. TLS verification and a 10-second deadline apply; redirects and automatic resend are disabled for this mode.

Provision outbound signing and inbound callback secrets separately. Neither mode exports secrets to the setup UI or runs a remote check as part of the dry run. Protect your relay like the application itself; never forward real messages to public test tools.
