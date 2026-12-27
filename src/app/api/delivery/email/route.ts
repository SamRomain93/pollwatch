import { callbackResponse, mailDeliveryConfig, signedEvent } from '@/lib/notify/delivery'
import { applyMailEvent } from '@/lib/notify/delivery-store'

export const runtime = 'nodejs'

export async function POST(request: Request) {
  const config = mailDeliveryConfig()
  if (config.mode !== 'on') return callbackResponse(503)
  const decoded = await signedEvent(request, 'mail', config.secret)
  if (!decoded.ok) return callbackResponse(decoded.status)
  if (decoded.event.source !== config.source) return callbackResponse(400)
  try {
    const result = await applyMailEvent(decoded.event)
    return callbackResponse(result === 'unmatched' ? 409 : 200)
  } catch {
    return callbackResponse(503)
  }
}
