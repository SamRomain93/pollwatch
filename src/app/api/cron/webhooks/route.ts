import { safeEqual } from '@/lib/auth/password'
import { json } from '@/lib/integrations/http'
import { runCron } from '@/lib/integrations/webhook-cron'

export const runtime = 'nodejs'
export const maxDuration = 30

export async function POST(request: Request) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret) return json({ error: 'unavailable' }, 503)
  if (!safeEqual(request.headers.get('authorization') ?? '', `Bearer ${cronSecret}`)) {
    return json({ error: 'unauthorized' }, 401)
  }
  try {
    const secret = process.env.POLLWATCHER_WEBHOOK_SECRET
    if (secret && safeEqual(secret, cronSecret)) return json({ error: 'unavailable' }, 503)
    return json(await runCron(process.env.POLLWATCHER_WEBHOOK_URL, secret))
  } catch {
    return json({ error: 'unavailable' }, 503)
  }
}
