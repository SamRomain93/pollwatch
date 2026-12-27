// Trusted server/CLI code only. The standalone CLI cannot import Next's server-only DB module.
import { Pool, type PoolClient } from 'pg'
import { buildPoolConfig, requireDatabaseUrl } from '@/lib/db/connection-url'
import type { MailEvent, StopEvent } from './delivery'

let pool: Pool | undefined
function database() {
  if (!pool) {
    pool = new Pool({
      ...buildPoolConfig(requireDatabaseUrl()), max: 2, allowExitOnIdle: true,
      connectionTimeoutMillis: 3_000, statement_timeout: 4_000, query_timeout: 5_000,
    })
    pool.on('error', () => console.error('[delivery] database connection error'))
  }
  return pool
}

async function transaction<T>(run: (client: PoolClient) => Promise<T>) {
  const client = await database().connect()
  let usable = true
  try {
    await client.query('BEGIN')
    const result = await run(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    try { await client.query('ROLLBACK') } catch { usable = false }
    throw error
  } finally {
    client.release(!usable)
  }
}

export async function isEmailSuppressed(recipient: string): Promise<boolean> {
  const result = await database().query<{ blocked: boolean }>(
    `SELECT EXISTS(SELECT 1 FROM public.notification_mail_suppressions WHERE recipient = $1)
         OR EXISTS(SELECT 1 FROM public.volunteers
                    WHERE lower(email) = $1 AND email_suppressed_at IS NOT NULL) AS blocked`,
    [recipient],
  )
  return result.rows[0]?.blocked !== false
}

export async function recordAccepted(source: string, id: string, recipient: string) {
  await database().query(
    `INSERT INTO public.notification_mail_deliveries (source, message_id, recipient)
     VALUES ($1, $2, $3) ON CONFLICT (source, message_id, recipient) DO NOTHING`,
    [source, id, recipient],
  )
}

const ranks = { accepted: 0, deferred: 1, delivered: 2, bounced: 3, complained: 4 } as const
type Status = keyof typeof ranks

async function claimEvent(client: PoolClient, channel: 'mail' | 'sms', source: string, id: string, subject: string) {
  const result = await client.query(
    `INSERT INTO public.notification_callback_events (channel, source, event_id, subject_key)
     VALUES ($1, $2, $3, $4) ON CONFLICT (channel, source, event_id) DO NOTHING`,
    [channel, source, id, subject],
  )
  return result.rowCount === 1
}

async function suppress(conn: Pool | PoolClient, recipient: string, reason: 'bounced' | 'complained') {
  await conn.query(
    `INSERT INTO public.notification_mail_suppressions (recipient, reason) VALUES ($1, $2)
     ON CONFLICT (recipient) DO UPDATE SET reason = excluded.reason
     WHERE public.notification_mail_suppressions.reason = 'bounced' AND excluded.reason = 'complained'`,
    [recipient, reason],
  )
}

export async function applyMailEvent(event: MailEvent): Promise<'applied' | 'replay' | 'unmatched'> {
  return transaction(async (client) => {
    const receipt = await client.query<{ status: Status }>(
      `SELECT status FROM public.notification_mail_deliveries
       WHERE source = $1 AND message_id = $2 AND recipient = $3 FOR UPDATE`,
      [event.source, event.messageId, event.recipient],
    )
    const current = receipt.rows[0]?.status
    if (!current) return 'unmatched'
    if (!await claimEvent(client, 'mail', event.source, event.eventId, event.recipient)) return 'replay'
    if (ranks[event.status] > ranks[current]) {
      await client.query(
        `UPDATE public.notification_mail_deliveries SET status = $4, status_at = now()
         WHERE source = $1 AND message_id = $2 AND recipient = $3`,
        [event.source, event.messageId, event.recipient, event.status],
      )
      if (event.status === 'complained' || event.status === 'bounced') {
        await suppress(client, event.recipient, event.status)
      }
    }
    return 'applied'
  })
}

export async function canText(volunteerId: string, stored: string, phone: string, policy: { key: string; revision: string }) {
  // Check the validated policy revision in the same read as the grant and STOP;
  // a policy edit after it was loaded is not permission to text.
  const result = await database().query<{ allowed: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM public.volunteers
                    WHERE id = $1 AND cell_phone = $2 AND sms_consent_phone = $2
                      AND sms_consent_at <= now() AND length(btrim(sms_consent_text)) > 0)
       AND EXISTS (SELECT 1 FROM public.site_content WHERE key = $4
                   AND CASE WHEN key = $4 THEN value::jsonb ->> 'revision' = $5 ELSE false END)
       AND NOT EXISTS (SELECT 1 FROM public.notification_sms_stops WHERE phone = $3) AS allowed`,
    [volunteerId, stored, phone, policy.key, policy.revision],
  )
  return result.rows[0]?.allowed === true
}

export async function applySmsStop(event: StopEvent): Promise<void> {
  await transaction(async (client) => {
    if (!await claimEvent(client, 'sms', event.to, event.eventId, event.from)) return
    await client.query(
      `INSERT INTO public.notification_sms_stops (sender, phone) VALUES ($1, $2)
       ON CONFLICT (sender, phone) DO NOTHING`,
      [event.to, event.from],
    )
  })
}
