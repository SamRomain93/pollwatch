import { calendarDownload } from '@/lib/integrations/calendar-response'

export function GET() {
  return calendarDownload(null)
}
