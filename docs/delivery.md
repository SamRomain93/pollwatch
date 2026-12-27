# Delivery, suppression and SMS

Complete [installation](installation.md) or the [standalone upgrade](upgrading.md) and check `/admin/health` before running live mail or enabling SMS. Startup applies the delivery tables as part of the bundled journal. The web process, scheduled jobs and mail CLI use the application's private `DATABASE_URL`. Only the trusted database role can read the notification tables. `npm run email:check` without `--send` validates configuration without contacting PostgreSQL or a provider.

## Email deliverability

Every live mail POST checks both existing volunteer suppressions and the local address suppression list immediately before sending, including retries and administrative or backup email. Case is folded; this applies even when callback tracking is disabled. If the check is unavailable, mail is not sent. A delivery already in flight cannot be canceled this way.

For normalized delivery feedback from any configured mail transport:

```dotenv
EMAIL_DELIVERY_SOURCE=primary-mail-account
EMAIL_DELIVERY_WEBHOOK_SECRET=
```

Use a distinct source per provider account/stream (`[a-z0-9][a-z0-9_-]{0,63}`), and a unique high-entropy webhook secret represented as 32–512 printable non-space ASCII characters. Both settings are required together. For `EMAIL_PROVIDER=api`, also set `idPath` or `idHeader` in `EMAIL_API_CONFIG` to the stable send receipt. Presets already declare their receipt field. The relay must normalize callback IDs to the *same* ID returned on send: some vendors give different IDs in their send response and event stream. The app does not receive vendor webhook formats or verify vendor-specific signatures directly. Configure a trusted relay to verify provider authentication, normalize the event, then sign and deliver it. Do not expose a public re-signing endpoint.

Have that relay `POST https://<app-host>/api/delivery/email` with a payload such as:

```json
{"source":"primary-mail-account","eventId":"mail-event.42","messageId":"mail-receipt.37","recipient":"volunteer@example.test","status":"bounced"}
```

- `eventId` is a stable unique event ID for that source (1–200 printable non-space ASCII characters), including on retries. `messageId` is the matching send receipt (1–256 printable ASCII characters, no leading or trailing whitespace); include the actual original recipient, not a replacement address.
- The callback accepts `deferred` (temporary problem, no suppression), `delivered` (the provider confirms delivery to the receiving mail system, not inbox placement or reading), `bounced` **only for a permanent/hard bounce**, and `complained` (spam complaint). Do not translate transient provider failures, opens or clicks into delivery or suppression. Higher-priority status wins (`complained` > `bounced` > `delivered` > `deferred` > `accepted`), regardless of event order. A hard bounce or complaint suppresses all app mail to that address. Successful or delayed events do not clear a suppression. For a verified typo/correction, use the corrected address; do not silently clear a complaint.
- A send API's `2xx` is **acceptance**, not delivery. The receipt ledger initially records `accepted`. No callback means no delivery conclusion. The existing Campaign Commander confirmation poll records matched final outcomes separately under `@campaign-commander`; its `sent` status is not treated as confirmed delivery. Other transports are not polled. A pre-migration confirmation receipt with no stored binding cannot suppress the volunteer's current address through the poller. Generic callback state lives in the ledger, not the confirmation-poll fields. Query the private `notification_mail_deliveries` table by source and receipt for operations; the reminders cron's `sent` counter counts accepted email submissions, not delivery.
- If the provider accepts but omits a usable receipt or receipt storage fails, the app reports acceptance and logs a fixed diagnostic, so callers do not submit it again merely to obtain tracking. Reconcile it in the provider dashboard; the app cannot match its callback. Signed and OAuth sends do not retry ambiguous requests. Scheduled confirmations, reminders and schedule-change notices also use a single attempt. Other static-key callers retain the bounded legacy retries. When changing providers, drain outstanding events first, assign a new source and secret, and leave local suppressions intact.

In **Admin → Schedule** (`/admin/schedule`), the review receipt confirms the exact plan the owner reviewed; it is not a mail receipt. After the edit commits, the app groups assignment and waitlist changes into one notice per affected person, using their current email address. **Email accepted** means the transport acknowledged the submission, not that the volunteer saw it. Use the listed follow-up links for skipped or unconfirmed notices and check the provider dashboard before retrying an unconfirmed submission. A waitlist notice does not turn a waitlist entry into an assignment.

### Signature and retry protocol (both callbacks)

Expose only HTTPS to callers. Configure any reverse proxy to preserve the original HTTPS scheme to Next.js and limit the public request body. Do not use query strings, cookies or browser authentication for callbacks. Send `Content-Type: application/json`, uncompressed UTF-8 JSON (maximum 32 KiB) with two headers:

- `X-PW-Timestamp`: 10-digit Unix seconds for this callback attempt. Keep clocks synchronized; tolerance is ±300 seconds.
- `X-PW-Signature`: `v1=` followed by lowercase hex HMAC-SHA-256, using the callback secret as literal UTF-8. Sign the ASCII bytes of `<context>.<timestamp>.` followed by the exact received body bytes. The context is `pw-mail-event-v1` for mail and `pw-sms-event-v1` for SMS. Do not add a trailing newline unless it is part of the transmitted body.

`200 {"ok":true}` acknowledges a committed or already applied event. `409` on email means the source/message/recipient tuple could not yet be matched; retry with bounded backoff (the event may have beaten the send receipt), then investigate the mapping. `503` means unavailable or unconfigured; alert or retry as appropriate. Other non-2xx statuses signal malformed or unauthenticated input; do not retry unchanged. On retry keep the same event ID and payload, but use a fresh timestamp/signature if needed. The callback atomically stores a replay ID and its effects; raw callback bodies, headers and message content are not stored. Never log them at the relay/proxy either.

## Optional shift SMS

SMS ships disabled. Leave it disabled until you have an approved messaging campaign/sender where required (including US A2P 10DLC as applicable), separate opt-in capture, a trusted SMS HTTPS relay and functioning inbound carrier opt-out. A phone field, email approval, or general volunteer agreement is not SMS consent.

1. Configure your relay with an SMS provider and an inbound-capable sender in E.164. Have it process carrier STOP immediately, independently of this app. Normalize valid opt-out keywords to `STOP` and forward signed events to `https://<app-host>/api/delivery/sms` using the signature protocol above and the `pw-sms-event-v1` context:

   ```json
   {"eventId":"sms-stop.43","from":"+12025550174","to":"+12025550160","action":"STOP"}
   ```

   Only events addressed to `SMS_FROM` are accepted. Once recorded, a STOP blocks the normalized number installation-wide, even if assigned to another volunteer or the sender later changes. Keep inbound forwarding active when outbound SMS is disabled. This connector does not auto-resubscribe on START; handle renewed consent and suppression removal only through a vetted operator process and the provider.
2. Set these private server settings. The webhook credential must differ from the API key and from mail signing keys. Keep `SMS_ENABLED=false` until you have verified inbound STOP and consent end to end.

   ```dotenv
   SMS_ENABLED=false
   SMS_API_URL=https://sms-relay.example.test/send
   SMS_API_KEY=
   SMS_FROM=+12025550160
   SMS_STOP_WEBHOOK_SECRET=
   ```

3. In the owner's **Intake and privacy policy** page (`/admin/policy`), complete and review the policy, open volunteer intake, set **Cell phone** to optional or required, and fill in **Optional SMS opt-in wording** with a disclosure that accurately describes this deployment and its reminders. Use the public web registration form to collect affirmative, separate consent for the submitted number. The checkbox is unchecked by default and not required to register. Paper entry, import, interest, existing phone numbers and general registration consent do not grant it. A number change clears inherited consent; do not manufacture or backfill consent. For existing records without an exact grant, use another permitted channel.
4. Before dispatch, the app requires current reviewed, enabled volunteer intake with the cell field visible and nonblank SMS opt-in wording. Pausing intake, hiding Cell phone or clearing the opt-in wording pauses text reminders, even for earlier opt-ins. The adapter separately checks that the same policy revision is still active, that the volunteer still has the exact phone they opted in with, and that the normalized number has no STOP. Missing policy, unavailable checks, unbound consent or a STOP never authorize a send. Previously accepted texts cannot be recalled.
5. The outbound relay receives `POST` with `Authorization: Bearer <SMS_API_KEY>`, JSON `{"from":"+12025550160","to":"+12025550174","text":"Your shift reminder. Reply STOP to opt out."}`, and a 10-second deadline; redirects are rejected. Return `2xx` only for acceptance and optionally `{"id":"receipt"}`. Return `4xx` only for definite refusal. Timeouts and `5xx` are ambiguous; the reminder job holds that claim for operator review instead of automatically sending another text. SMS runs independently of email; its optional receipt identifies acceptance, not delivery. After verification, set `SMS_ENABLED=true` and restart the app.

### Connect a different SMS provider

The default outbound contract above is for a relay. You can also submit directly to a compatible HTTPS API. **Inbound STOP remains mandatory**: process opt-outs at the provider and use a trusted adapter to authenticate and normalize native events into the signed callback above. A provider signature is not a PollWatcher signature. Do not enable live reminders just because the outbound test succeeded.

Set `SMS_API_URL` to the final endpoint and store the sending credential in `SMS_API_KEY`. Use `SMS_API_CONFIG` for an optional JSON mapping, not for a password. In a secret manager paste raw JSON; in a Compose env file wrap the one-line JSON in single quotes. Examples:

- **Form and Basic authentication.** Replace the sample username (e.g., an account ID). The password comes from `SMS_API_KEY`.

```json
{"format":"form","auth":{"username":"sample"},"fields":{"from":"From","to":"To","text":"Body"},"idPath":"sid"}
```

- **JSON and a custom key header.** Require a boolean in the response before recording success. Use your provider's documented field names.

```json
{"auth":{"header":"X-Sms-Token"},"fields":{"from":"sender","to":"target","text":"message"},"successPath":"data.ok","successValue":true,"idPath":"data.id"}
```

Only flat outgoing fields are supported. `format` is `json` (default) or `form`. Omitting `auth` sends Bearer authentication. Header authentication accepts an optional literal `prefix` such as `Token ` before the key. The three field names must be distinct. The app supplies the E.164 sender and destination, appends opt-out wording and checks consent regardless of mapping. No templates or extra recipients. Dotted paths read nested JSON. `idPath` defaults to `id` and is optional evidence, not proof of acceptance. `successPath` and `successValue` must be set together; use them whenever `2xx` can include an application-level failure. A mismatch is unknown, never an automatic retry. If the provider returns mixed success statuses that a single equality cannot represent, use a relay.

Run `npm run sms:check` in a source checkout with server settings or a private `.env.local`. The check is offline; it does not load `.env.live`. It validates syntax, not provider access, consent, STOP forwarding or delivery. `npm run test:transports` uses only temporary local receivers. Before enabling live sends, verify both directions with a consenting test number. Keep the app on a supported, approved sender and monitor provider-side opt-outs.

For SDK-only APIs, nested request bodies, custom signatures or non-HTTP services, put a trusted translator between the default outbound contract and your provider. Use only the configured recipient, preserve the opt-out text and return success only after provider acceptance. Map the provider's event ID and sender correctly on the inbound path. Protect the relay like the application and retain no raw message logs. Do not pass the app's secret to a third party as a callback URL parameter.

## Privacy, retention and erasure

The ledger contains lowercased email addresses and provider receipt IDs. Suppression contains addresses and a reason, SMS STOP records contain E.164 numbers and sender IDs, and the replay log contains event IDs and the corresponding subject address or phone. None of these tables stores account links, message bodies, tokens, names or birthdates. Restrict database access and backups as for other contact data.

For erasure or correction, pause relevant sends and relay retries. Address provider, relay and backup copies separately. Volunteer erasure removes matching mail receipts and clears the address or phone (`subject_key`) on matching callback events in the same transaction. It preserves replay IDs, opt-outs and STOP records. Editing or clearing a cell number in the admin contact form also detaches the old number from callback events and clears SMS consent in the same transaction. For changes outside the app, apply the same treatment to the former address and canonical E.164 number manually. Do not match on a blank subject. Keep event IDs opaque, never embed contact details. Removing the only suppression can authorize a future send; follow your opt-out policy and verify provider-side denial before clearing local deny-list entries. An outstanding authenticated STOP can recreate its suppression.

Set an operator retention job for receipts and replay metadata as appropriate to your provider's longest event/retry period. Never prune replay IDs inside the relay's retry period (or within the signature window). Do not prune active suppressions as part of receipt cleanup. When a receipt has been erased or aged out, its email callback will no longer match or create a suppression.
