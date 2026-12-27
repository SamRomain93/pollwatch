# Standalone integrations

Complete [installation](installation.md) or [upgrading](upgrading.md) before enabling integrations. REST access is off until the owner issues keys. Webhook delivery and event capture are off until explicitly configured and an authenticated scheduler invocation succeeds. Calendar downloads require an active volunteer session and no additional configuration.

## Read-only API

Sign in as the owner and open `/admin/integrations`. Give the key a non-sensitive label, select only the needed scopes, and copy the key from the issuance result. The plaintext is never stored; if it is lost, revoke it and issue another. Keys expire after 90 days. Revocation takes effect for new authorization checks; a request that authorized before revocation can finish. Deactivation or demotion of the issuing owner revokes their keys. To rotate a key, issue the replacement, update the client, then revoke the old key.

Use HTTPS and `Authorization: Bearer <key>`. Never put keys in URLs, browser code, screenshots, or request logs. This interface does not support CORS for browser integrations. For example, from a trusted server with a key already set in its environment:

```sh
curl --fail-with-body -H "Authorization: Bearer $POLLWATCHER_API_KEY" \
  'https://pollwatch.example.test/api/v1/elections?limit=25'
```

| Method and path | Scope | Data |
| --- | --- | --- |
| `GET /api/v1/elections` | `elections:read` | `id`, `slug`, `name`, `kind`, `electionDate`, `earlyVotingStart`, `earlyVotingEnd`, `shiftSignupsOpen` for active elections. Dates are `YYYY-MM-DD`; early-voting dates may be null. |
| `GET /api/v1/sites?election=<slug>` | `sites:read` | `id`, `slug`, `name`, `kind`, `street`, `city`, `state`, `postalCode` for sites with scheduled shifts in that active election. Unknown/inactive elections and elections without sites return an empty page. `postalCode` can be null. |
| `GET /api/v1/coverage?election=<slug>` | `coverage:read` | `election`, `shifts`, `primaryCapacity`, `primaryFilled`, `backupCapacity`, `backupFilled`. Totals are across the entire election schedule, not per site or time; no-shows do not count toward filled capacity. Unknown/inactive elections return `404`. |

The list endpoints return `{ "data": [...], "nextCursor": null }` on the last page. For more rows, pass `after=<nextCursor>` without altering the other filters. Default `limit` is 50, accepted values are 1–100, and rows are ordered by ID. Pagination is not a snapshot. Coverage returns `{ "data": { ... } }`. Errors return `{ "error": "..." }`: `400` for bad parameters, `401` for missing/invalid/expired/revoked keys, `403` for missing scopes, and `503` if unavailable. Responses are private and not cacheable. Deployments exposed to the Internet should rate-limit requests at the ingress and redact `Authorization` at every layer.

The API does not publish volunteer or staff records, assignment IDs, personal information, attendance records, internal site notes, or per-site staffing. Scope access to aggregate coverage is still optional; only grant it to clients that need it.

## Private calendar downloads

- `GET /api/calendar` downloads the signed-in volunteer’s next 500 upcoming or in-progress assignments as `pollwatcher-shifts.ics`.
- `GET /api/calendar/<assignmentId>` downloads one of that same volunteer’s assignments, including past assignments that still exist. Other volunteers’ IDs return the same `404` as a missing assignment.

Dates are serialized as UTC instants from the stored schedule. Your calendar displays them in its configured time zone, including across daylight-saving transitions. Files contain the election, role, site, and time, but not names, contacts, other assignments, or account identifiers. Keep the downloaded files and imported events private: the organizer cannot erase copies on your device or calendar provider. Re-download after schedule changes, or remove canceled entries in your calendar. These are snapshots, not a live subscription. Many calendar clients cannot use the volunteer session, and no secret-bearing subscription URL is issued.

## Optional webhook worker

Configure these **server-only** settings, not `NEXT_PUBLIC_*` settings:

| Setting | Use |
| --- | --- |
| `POLLWATCHER_WEBHOOK_URL` | One operator-controlled HTTPS receiver on port 443, with a public IPv4 DNS answer. Use a DNS hostname; no login, token query, or fragment. |
| `POLLWATCHER_WEBHOOK_SECRET` | At least 32 bytes of randomly generated signing material, shared only with the receiver. |
| `CRON_SECRET` | Separate bearer secret for the job caller. This may be the deployment’s existing cron authentication secret. |

Schedule an authenticated **POST** to `/api/cron/webhooks` (for example, once a minute from an external scheduler). Send `Authorization: Bearer <CRON_SECRET>`. This route only accepts its receiver settings from the environment, not from request inputs. The caller receives batch counts, not receiver responses. Use a scheduler that supports POST; a GET-only scheduler is not compatible. The first successful run enables capture for future DB changes, not historical backfill. Authenticated runs renew the capture lease; without a successful renewal it expires within 24 hours. Use an egress firewall as additional protection against private or platform-internal destinations.

The worker validates and pins a public IPv4 address per batch, verifies the certificate for the configured hostname, and does not follow redirects or read response bodies. Each run claims at most eight due rows. Delivery uses a four-second request deadline, independent database leases, and a maximum of six attempts. Timeouts, network errors, and `408`, `425`, `429`, or `5xx` responses retry after 1, 2, 4, 8, and 16 minutes, subject to scheduler cadence; any `2xx` acknowledges receipt. Other statuses (including redirects) are discarded. Concurrent workers can claim distinct rows; a crash after transmission can lead to redelivery after the two-minute lease. There is no ordering or exactly-once guarantee.

Example JSON body:

```json
{"version":1,"id":"11111111-2222-4333-8444-555555555555","type":"assignment.changed","occurredAt":"2026-12-01T20:00:00.000Z"}
```

- `assignment.changed` signals an assignment insert, direct release, or update affecting coverage for an active election. It does not report volunteer erasure cascades or changes that do not affect coverage. `election.changed` signals a change to exposed election information or visibility, including owner edits to an active schedule, seat counts or a site used by an active election. These are prompts to refetch REST data, not a complete change feed. Reconcile periodically to cover outages, erasures and direct database maintenance. Previews and rolled-back changes do not enqueue events.
- Events include only the random delivery ID, type, version, and a minute-rounded time. Neither payload nor outbox includes subject IDs, contact data, cancellation reasons, or sensitive fields. Site/election deletions do not attach deleted content. Do not manually delete assignments in a separate statement before erasing a volunteer if you want to avoid triggering a generic assignment invalidation; use the volunteer cascade.
- `X-PollWatcher-Delivery` is the same random ID for every attempt. `X-PollWatcher-Timestamp` is the current send time in Unix seconds. `X-PollWatcher-Signature` is `v1=` followed by hex HMAC-SHA-256 over `timestamp + "." + raw UTF-8 body` using the configured secret. Verify the exact bytes in constant time before processing, reject stale send timestamps (for example, beyond five minutes), ensure delivery header and body ID agree, and deduplicate successful delivery IDs for at least seven days. Never reserialize the received JSON before verifying it.

### Disable, purge, and rotate

To disable sending, remove both `POLLWATCHER_WEBHOOK_*` settings. Run the authenticated worker once with the settings removed to suspend capture immediately; it otherwise expires automatically. Stop old scheduler/runtime instances before changing destinations. Pending rows are bound to a digest of the original URL and cannot follow a URL change. Rotating the signing secret does not change that binding: coordinate verifier deployment before resuming sends.

The worker ignores rows more than seven days old and prunes up to 1,000 per invocation, even with delivery disabled. If permanently retiring the scheduler, ask the DB operator to purge old rows; the age cutoff does not physically erase them without a run. The owner account deletion cascade removes its API keys. Expired or revoked keys stop authenticating but their metadata remains unless purged. Example optional maintenance for a trusted DB operator, after applying the organization's retention policy:

```sql
DELETE FROM public.integration_webhook_outbox
WHERE occurred_at < now() - interval '7 days';

DELETE FROM public.integration_api_keys
WHERE expires_at < now() - interval '30 days'
   OR revoked_at < now() - interval '30 days';
```

The integration tables enable RLS and revoke browser-role grants. Keep database backups containing integration state private. Retention and deletion of data pulled by a REST client or downloaded/imported into a calendar are the responsibility of that recipient.
