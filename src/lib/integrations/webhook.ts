import 'server-only'

import { createHmac } from 'node:crypto'
import { Resolver } from 'node:dns/promises'
import { request } from 'node:https'
import { BlockList, isIP, type LookupFunction } from 'node:net'

export type WebhookKind = 'assignment.changed' | 'election.changed'
export type ClaimedEvent = { id: string; kind: WebhookKind; occurredAt: Date; claimId: string; attempts: number }
export type DeliveryResult = 'success' | 'retry' | 'discard'

const denied = new BlockList()
for (const [network, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['168.63.129.16', 32], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24],
  ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) denied.addSubnet(network, prefix, 'ipv4')

export const isPublicIpv4 = (address: string) => isIP(address) === 4 && !denied.check(address, 'ipv4')

export function parseWebhookUrl(value: string) {
  const endpoint = new URL(value)
  const host = endpoint.hostname
  const dnsName = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/
  if (value.length > 2048 || /[\x00-\x20\x7f\\]/.test(value) || !/^https:\/\//i.test(value) ||
      endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.port ||
      value.includes('@') || value.includes('?') || value.includes('#') ||
      host.length > 253 || isIP(host) || !dnsName.test(host) ||
      /\.(?:localhost|local|internal|test|invalid|example|onion|arpa)$/.test(host)) {
    throw new Error('Invalid webhook receiver URL')
  }
  return endpoint
}

export type ResolvedWebhook = { endpoint: URL; address: string; lookup: LookupFunction }

export async function resolveWebhook(endpoint: URL, resolve4 = (host: string) =>
  new Resolver({ timeout: 1200, tries: 1 }).resolve4(host)) : Promise<ResolvedWebhook> {
  // Deliberately IPv4-only. Resolve once, reject mixed private/public answers,
  // and pin the chosen address to the socket; keep the DNS name for SNI/TLS.
  const hostname = endpoint.hostname
  const addresses = await resolve4(hostname)
  if (addresses.length === 0 || addresses.some((address) => !isPublicIpv4(address))) {
    throw new Error('Receiver does not resolve only to public IPv4 addresses')
  }
  const address = addresses[0]
  const lookup: LookupFunction = (host, options, callback) => {
    if (host !== hostname || options.all) {
      callback(new Error('Unexpected webhook DNS request'), '', 0)
      return
    }
    callback(null, address, 4)
  }
  return { endpoint, address, lookup }
}

export function envelope({ id, kind, occurredAt }: Pick<ClaimedEvent, 'id' | 'kind' | 'occurredAt'>) {
  return JSON.stringify({ version: 1, id, type: kind, occurredAt: occurredAt.toISOString() })
}

export const signWebhook = (body: string, timestamp: string, secret: string) =>
  `v1=${createHmac('sha256', secret).update(`${timestamp}.${body}`, 'utf8').digest('hex')}`

export function classifyStatus(status: number): DeliveryResult {
  if (status >= 200 && status < 300) return 'success'
  if (status === 408 || status === 425 || status === 429 || (status >= 500 && status <= 599)) return 'retry'
  return 'discard'
}

export function sendWebhook(target: ResolvedWebhook, secret: string, event: ClaimedEvent): Promise<DeliveryResult> {
  const body = envelope(event)
  const timestamp = String(Math.floor(Date.now() / 1000))
  return new Promise((resolve, reject) => {
    const outgoing = request({
      protocol: 'https:', hostname: target.endpoint.hostname, port: 443, path: target.endpoint.pathname,
      method: 'POST', agent: false, rejectUnauthorized: true, servername: target.endpoint.hostname,
      family: 4, lookup: target.lookup,
      signal: AbortSignal.timeout(4000), maxHeaderSize: 8192,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(body, 'utf8'),
        'X-PollWatcher-Delivery': event.id,
        'X-PollWatcher-Timestamp': timestamp,
        'X-PollWatcher-Signature': signWebhook(body, timestamp, secret),
      },
    }, (incoming) => {
      // No redirects or body reads: only the response status matters.
      resolve(classifyStatus(incoming.statusCode ?? 503))
      incoming.destroy()
    })
    outgoing.on('error', reject)
    outgoing.end(body)
  })
}
