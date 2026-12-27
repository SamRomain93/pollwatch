import { read } from '@/lib/integrations/rest'

export function GET(request: Request) {
  return read('elections', request)
}
