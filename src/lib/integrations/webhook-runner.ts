import 'server-only'

import type { ClaimedEvent, DeliveryResult } from './webhook'

export const MAX_ATTEMPTS = 6
const BATCH_SIZE = 8

export async function deliverBatch(
  destination: string,
  claim: (destination: string, limit: number) => Promise<ClaimedEvent[]>,
  send: (event: ClaimedEvent) => Promise<DeliveryResult>,
  finish: (event: ClaimedEvent, result: DeliveryResult, delaySeconds: number) => Promise<boolean>,
) {
  const summary = { delivered: 0, retrying: 0, discarded: 0, leaseLost: 0 }
  const events = await claim(destination, BATCH_SIZE)
  const outcomes = await Promise.allSettled(events.map(async (event) => {
    let result = await send(event).catch(() => 'retry' as const)
    if (result === 'retry' && event.attempts >= MAX_ATTEMPTS) result = 'discard'
    const delay = result === 'retry' ? 60 * 2 ** (event.attempts - 1) : 0
    if (!await finish(event, result, delay)) summary.leaseLost++
    else if (result === 'success') summary.delivered++
    else if (result === 'retry') summary.retrying++
    else summary.discarded++
  }))
  // Let all claimed rows settle before returning to a serverless runtime. A
  // failed write leaves the lease in place for recovery after a crash.
  if (outcomes.some((item) => item.status === 'rejected')) throw new Error('Could not settle webhook batch')
  return summary
}
