import { callbackResponse, signedEvent } from '@/lib/notify/delivery'
import { applySmsStop } from '@/lib/notify/delivery-store'
import { smsStopConfig } from '@/lib/notify/sms'

export const runtime = 'nodejs'

export async function POST(request: Request) {
  // Pending STOPs must still be accepted after outbound SMS is switched off.
  const config = smsStopConfig()
  if (!config) return callbackResponse(503)
  const decoded = await signedEvent(request, 'sms', config.secret)
  if (!decoded.ok) return callbackResponse(decoded.status)
  if (decoded.event.to !== config.sender) return callbackResponse(400)
  try {
    await applySmsStop(decoded.event)
    return callbackResponse(200)
  } catch {
    return callbackResponse(503)
  }
}
