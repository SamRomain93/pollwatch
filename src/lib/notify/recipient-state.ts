import { sql } from 'drizzle-orm'
import { volunteers } from '@/lib/db/schema'

// Read both the historic row flag and address-level blocks retained across
// deletion/reimport. Invitation-only withdrawals are separate, not bounces.
export const effectiveEmailBlock = sql<Date | null>`coalesce(${volunteers.emailSuppressedAt}, (
  select blocked.suppressed_at from public.notification_mail_suppressions blocked
  where blocked.recipient = lower(btrim(${volunteers.email}))
))`.mapWith(volunteers.emailSuppressedAt)
export const volunteerEmailSuppressed = sql<boolean>`(${effectiveEmailBlock} is not null)`
