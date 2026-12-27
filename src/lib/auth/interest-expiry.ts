import 'server-only'
import { sql } from 'drizzle-orm'

// The limiter can reserve an attempt even if no interest record is saved.
// Run on reservation and from the retention job, independently of profile expiry.
export const INTEREST_WINDOW_MINUTES = 60
export const expireInterestAttempts = sql`delete from public.auth_attempts
  where kind = 'interest' and created_at <= now() - make_interval(mins => ${INTEREST_WINDOW_MINUTES}::int)`
