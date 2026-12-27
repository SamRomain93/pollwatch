import 'server-only'

import { sql } from 'drizzle-orm'

import { db } from '@/lib/db'
import type { RawRow } from './store'
import { MAX_ATTEMPTS } from './webhook-runner'
import type { ClaimedEvent, DeliveryResult } from './webhook'

export async function activateCapture(destination: string) {
  await db.execute(sql`
    INSERT INTO public.integration_webhook_capture (singleton, destination, enabled_until)
    VALUES (true, ${destination}, now() + interval '24 hours')
    ON CONFLICT (singleton) DO UPDATE SET destination = excluded.destination, enabled_until = excluded.enabled_until
    WHERE integration_webhook_capture.destination <> excluded.destination
       OR integration_webhook_capture.enabled_until < now() + interval '12 hours'
  `)
}

export async function suspendCapture() {
  await db.execute(sql`DELETE FROM public.integration_webhook_capture WHERE singleton`)
}

export async function pruneOutbox() {
  await db.execute(sql`
    DELETE FROM public.integration_webhook_outbox
    WHERE id IN (
      SELECT id FROM public.integration_webhook_outbox WHERE occurred_at < now() - interval '7 days'
      ORDER BY occurred_at, id LIMIT 1000 FOR UPDATE SKIP LOCKED
    )
  `)
}

export async function claim(destination: string, limit: number) {
  const result = await db.execute<RawRow<ClaimedEvent>>(sql`
    WITH due AS (
      SELECT q.id FROM public.integration_webhook_outbox q
      WHERE q.destination = ${destination}
        AND EXISTS (SELECT 1 FROM public.integration_webhook_capture c
                    WHERE c.singleton AND c.destination = q.destination AND c.enabled_until > now())
        AND q.delivered_at IS NULL AND q.discarded_at IS NULL
        AND q.attempts < ${MAX_ATTEMPTS} AND q.occurred_at >= now() - interval '7 days'
        AND q.available_at <= now() AND (q.lease_until IS NULL OR q.lease_until <= now())
      ORDER BY q.available_at, q.id
      LIMIT ${limit} FOR UPDATE SKIP LOCKED
    )
    UPDATE public.integration_webhook_outbox q
    SET attempts = q.attempts + 1, claim_id = gen_random_uuid(), lease_until = now() + interval '2 minutes'
    FROM due WHERE q.id = due.id
    RETURNING q.id, q.kind, q.occurred_at AS "occurredAt", q.attempts, q.claim_id AS "claimId"
  `)
  return result.rows.map(row => ({ ...row, occurredAt: new Date(row.occurredAt) }))
}

export async function finish(event: ClaimedEvent, result: DeliveryResult, delaySeconds: number) {
  const status = result === 'success' ? sql`delivered_at = now()` : result === 'discard'
    ? sql`discarded_at = now()` : sql`available_at = now() + ${delaySeconds}::int * interval '1 second'`
  const update = await db.execute(sql`
    UPDATE public.integration_webhook_outbox
    SET claim_id = NULL, lease_until = NULL, ${status}
    WHERE id = ${event.id}::uuid AND claim_id = ${event.claimId}::uuid AND lease_until > now()
    RETURNING id
  `)
  return update.rows.length === 1
}
