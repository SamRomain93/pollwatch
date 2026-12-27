import { safeEqual } from '@/lib/auth/password'
import { scheduledCleanup } from '@/lib/admin/retention'

export async function POST(req:Request) {
  const secret = process.env.CRON_SECRET?.trim()
  if (!secret || secret.length < 32) return new Response('Job not configured',{status:503})
  if (!safeEqual(req.headers.get('authorization') ?? '', `Bearer ${secret}`)) return new Response('Unauthorized',{status:401})
  try {
    const { interests,volunteers } = await scheduledCleanup()
    return Response.json({interests,volunteers},{headers:{'Cache-Control':'private, no-store'}})
  } catch { return new Response('Retention did not complete.',{status:503}) }
}
