import { calendarDownload } from '@/lib/integrations/calendar-response'

export async function GET(_request: Request, context: RouteContext<'/api/calendar/[assignmentId]'>) {
  return calendarDownload((await context.params).assignmentId)
}
