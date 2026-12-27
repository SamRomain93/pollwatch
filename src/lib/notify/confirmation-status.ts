/**
 * What the confirmations cron does with a status from Campaign Commander.
 *
 * Kept free of database and network code so it can be tested directly.
 */

/** Still waiting for confirmed delivery, including provider submission. */
export const PENDING_STATUSES = ['queued', 'reserved', 'sending', 'sent']
/** Delivery confirmed by the provider, or observed later by the recipient. */
export const DELIVERED_STATUSES = new Set(['delivered', 'opened', 'clicked'])
/** The send failed before it left. Safe to send a fresh link. */
export const RETRY_STATUSES = new Set(['failed'])
/**
 * Not worth another automatic send: a bounce or complaint will repeat, and
 * `unknown` may already be in the inbox. These alert the organizer instead.
 */
export const ALERT_STATUSES = new Set(['bounced', 'complained', 'unknown'])

export type DeliveryAction =
  | { kind: 'delivered'; status: string }
  | { kind: 'retry'; status: string }
  | { kind: 'alert'; status: string }
  | { kind: 'record'; status: string }
  | { kind: 'pending'; status: string; alertStuck: boolean }

/**
 * Decide the stored status and follow-up for one checked message.
 *
 * A volunteer who already clicked the link has the email, so the provider's
 * status is still recorded but nothing is re-sent or alerted. Before this,
 * those rows were never checked at all and stayed `queued` forever.
 */
export function decideDeliveryAction(params: {
  status: string
  previousStatus: string | null
  emailConfirmed: boolean
  stuck: boolean
}): DeliveryAction {
  const { status, previousStatus, emailConfirmed, stuck } = params
  if (DELIVERED_STATUSES.has(status)) return { kind: 'delivered', status }
  if (RETRY_STATUSES.has(status) || ALERT_STATUSES.has(status)) {
    if (emailConfirmed) return { kind: 'record', status }
    return RETRY_STATUSES.has(status) ? { kind: 'retry', status } : { kind: 'alert', status }
  }
  return {
    kind: 'pending',
    status: PENDING_STATUSES.includes(status) ? status : (previousStatus ?? 'queued'),
    alertStuck: stuck && !emailConfirmed && status !== 'sent' && previousStatus !== 'sent',
  }
}
