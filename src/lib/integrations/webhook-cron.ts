import 'server-only'

import { createHash } from 'node:crypto'

import { parseWebhookUrl, resolveWebhook, sendWebhook } from './webhook'
import { deliverBatch } from './webhook-runner'
import { activateCapture, claim, finish, pruneOutbox, suspendCapture } from './webhook-store'

export async function runCron(url: string | undefined, secret: string | undefined) {
  await pruneOutbox()
  if (!url && !secret) {
    await suspendCapture()
    return { disabled: true }
  }
  if (!url || !secret || Buffer.byteLength(secret, 'utf8') < 32) {
    await suspendCapture()
    throw new Error('Incomplete webhook configuration')
  }
  const endpoint = parseWebhookUrl(url)
  const destination = createHash('sha256').update(endpoint.href).digest('hex')
  const target = await resolveWebhook(endpoint)
  await activateCapture(destination)
  return deliverBatch(destination, claim, (event) => sendWebhook(target, secret, event), finish)
}
