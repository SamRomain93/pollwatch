import 'server-only'

import { and, eq, gt, lt, sql } from 'drizzle-orm'
import { headers } from 'next/headers'

import { hashToken } from '@/lib/auth/password'
import { expireInterestAttempts, INTEREST_WINDOW_MINUTES } from './interest-expiry'
import { getBrand } from '@/lib/brand'
import { DEFAULT_BRAND } from '@/lib/brand/profile'
import { db } from '@/lib/db'
import { authAttempts } from '@/lib/db/schema'
import { redactEmails } from '@/lib/redact'

type Kind = 'sign_in' | 'register' | 'activate' | 'password_reset' | 'interest'

/**
 * Rate limits for the unauthenticated endpoints.
 *
 * Two decisions worth knowing about, both driven by the fact that this site is
 * busiest on a single morning when it absolutely must work:
 *
 * 1. **The tight limit is per (identifier + IP), never per identifier alone.**
 *    Locking an account purely by username would hand anyone a way to lock the
 *    lead organizer out of the admin panel on election day just by guessing at
 *    his username from a coffee shop. Tying it to the source address means an
 *    attacker can only lock themselves out.
 *
 * 2. **The per-IP ceiling is generous.** Volunteers at a campaign office, a
 *    church hall, or on the same carrier NAT share an address. A strict IP
 *    limit would take the whole room offline. It is set high enough to be
 *    invisible to a room full of people and still stop a script spraying
 *    passwords across many usernames from one host.
 *
 * Nothing here locks permanently — every window rolls forward on its own, so
 * the worst case is a wait, not a support call.
 */
const RULES: Record<Kind, { perIdentity: number; perIp: number; windowMinutes: number }> = {
  // ~8 tries for someone who genuinely forgot which password they used.
  sign_in: { perIdentity: 8, perIp: 50, windowMinutes: 15 },
  // Registration sends mail, so the per-email cap is what stops the form being
  // used as an email bomb against one address. Completed sign-ups still count
  // toward that cap. They do not count toward the per-IP cap — a church hall
  // or carrier NAT would otherwise lock the whole room out after a handful of
  // successful registrations. The IP cap still bounds in-flight and failed
  // attempts from one address.
  register: { perIdentity: 5, perIp: 100, windowMinutes: 60 },
  // Save-only intake. Attempts remain unsuccessful for limiter accounting so
  // successful saves also consume the IP budget; no account lockout or mail.
  interest: { perIdentity: 5, perIp: 30, windowMinutes: INTEREST_WINDOW_MINUTES },
  // Tokens carry 256 bits of entropy, so this is belt and braces.
  activate: { perIdentity: 10, perIp: 30, windowMinutes: 15 },
  // Each request emails a standing key to whoever owns the address, so this
  // also stops the form being used to pester someone with reset mail.
  password_reset: { perIdentity: 5, perIp: 20, windowMinutes: 60 },
}

export type RateLimitResult =
  | { allowed: true }
  | { allowed: false; retryAfterSeconds: number; message: string }

/**
 * Client address, hashed.
 *
 * On Vercel `x-real-ip` and `x-forwarded-for` are set by the platform, so they
 * cannot be spoofed by the caller. Off-platform they can be — if this ever runs
 * somewhere without a trusted proxy in front, revisit this.
 */
async function clientIpHash(): Promise<string> {
  const h = await headers()
  const ip =
    h.get('x-real-ip') ??
    h.get('x-vercel-forwarded-for') ??
    h.get('x-forwarded-for')?.split(',')[0]?.trim() ??
    'unknown'
  return hashToken(ip)
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

export async function checkRateLimit(kind: Kind, identifier?: string | null): Promise<RateLimitResult> {
  const rule = RULES[kind]

  try {
    const ipHash = await clientIpHash()
    const since = new Date(Date.now() - rule.windowMinutes * 60_000)
    const id = identifier?.toLowerCase().trim() || null

    // Registration is the exception to "only failed rows count". A completed
    // sign-up is stored with succeeded = true so it drops out of the per-IP
    // tally, but it still has to count toward the per-email cap because it
    // sent mail. Every other kind keeps the old shape: failures only.
    const [row] = await db
      .select({
        // Already scoped to this IP by the WHERE clause below, so this narrows
        // to "same IP *and* same username".
        identityFailures: sql<number>`count(*) filter (
          where ${id === null ? sql`false` : sql`${authAttempts.identifier} = ${id}`}
          ${kind === 'register' ? sql`` : sql`and ${authAttempts.succeeded} = false`}
        )::int`,
        ipFailures: sql<number>`count(*) filter (where ${authAttempts.succeeded} = false)::int`,
        oldestIp: sql<Date | null>`min(${authAttempts.createdAt}) filter (
          where ${authAttempts.succeeded} = false
        )`,
        oldestIdentity: sql<Date | null>`min(${authAttempts.createdAt}) filter (
          where ${id === null ? sql`false` : sql`${authAttempts.identifier} = ${id}`}
          ${kind === 'register' ? sql`` : sql`and ${authAttempts.succeeded} = false`}
        )`,
      })
      .from(authAttempts)
      .where(
        and(
          eq(authAttempts.kind, kind),
          gt(authAttempts.createdAt, since),
          eq(authAttempts.ipHash, ipHash),
          kind === 'register' ? undefined : eq(authAttempts.succeeded, false),
        ),
      )

    const identityHit = id !== null && (row?.identityFailures ?? 0) >= rule.perIdentity
    const ipHit = (row?.ipFailures ?? 0) >= rule.perIp

    if (!identityHit && !ipHit) return { allowed: true }

    // Sign-in and the rest keep today's retry clock: the oldest failure from
    // this address, whoever it belonged to. A registration blocked only by the
    // per-email cap waits out that email's own attempts, including the
    // successful ones, so one full inbox does not inherit a neighbor's clock.
    const oldestIp = row?.oldestIp ? new Date(row.oldestIp) : since
    const oldestIdentity = row?.oldestIdentity ? new Date(row.oldestIdentity) : since
    const oldest =
      kind === 'register' && identityHit
        ? new Date(
            Math.min(oldestIdentity.getTime(), ipHit ? oldestIp.getTime() : oldestIdentity.getTime()),
          )
        : oldestIp
    const retryAfterSeconds = Math.max(
      30,
      Math.ceil((oldest.getTime() + rule.windowMinutes * 60_000 - Date.now()) / 1000),
    )
    const minutes = Math.ceil(retryAfterSeconds / 60)
    // Support-copy availability must never turn a denial into a fail-open check.
    const contact = kind === 'sign_in' ? (await getBrand().catch(() => DEFAULT_BRAND) ?? DEFAULT_BRAND) : null

    return {
      allowed: false,
      retryAfterSeconds,
      message:
        contact
          ? `Too many failed sign-in attempts. Try again in ${plural(minutes, 'minute')}, or email ${contact.email}${contact.phone ? ` or call ${contact.phone}` : ''} if you need help getting back in.`
          : `Too many attempts from this connection. Try again in ${plural(minutes, 'minute')}.`,
    }
  } catch (error) {
    // A limiter that fails closed would take sign-in down with it. Anything
    // that breaks this query breaks the sign-in query too, so allowing through
    // costs nothing and avoids turning a database blip into an outage.
    console.error('[rate-limit] check failed, allowing request:', redactEmails(error))
    return { allowed: true }
  }
}

/**
 * Reserve a save-only interest attempt in one transaction. Serializing by IP
 * bounds both budgets even when several independent action requests arrive
 * together. Transaction-scoped locks work with the production pooler.
 * Errors deliberately propagate: intake must not bypass an unreadable budget.
 * Historical authentication/registration limiter semantics remain unchanged.
 */
export async function reserveInterestAttempt(identifier: string): Promise<RateLimitResult> {
  const ipHash = await clientIpHash()
  const id = identifier.toLowerCase().trim()
  const rule = RULES.interest
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local lock_timeout = '3s'`)
    await tx.execute(sql`set local statement_timeout = '5s'`)
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${'pollwatcher:interest:' + ipHash}, 0))`)
    await tx.execute(expireInterestAttempts)
    const since = new Date(Date.now() - rule.windowMinutes * 60_000)
    const [row] = await tx.select({
      identityFailures: sql<number>`count(*) filter (where ${authAttempts.identifier} = ${id})::int`,
      ipFailures: sql<number>`count(*)::int`,
      oldestIp: sql<Date | null>`min(${authAttempts.createdAt})`,
    }).from(authAttempts).where(and(
      eq(authAttempts.kind, 'interest'),
      eq(authAttempts.ipHash, ipHash),
      eq(authAttempts.succeeded, false),
      gt(authAttempts.createdAt, since),
    ))
    if ((row?.identityFailures ?? 0) >= rule.perIdentity || (row?.ipFailures ?? 0) >= rule.perIp) {
      const oldest = row?.oldestIp ? new Date(row.oldestIp) : since
      const retryAfterSeconds = Math.max(30, Math.ceil((oldest.getTime() + rule.windowMinutes * 60_000 - Date.now()) / 1000))
      return {
        allowed: false,
        retryAfterSeconds,
        message: `Too many attempts from this connection. Try again in ${plural(Math.ceil(retryAfterSeconds / 60), 'minute')}.`,
      }
    }
    const [attempt] = await tx.insert(authAttempts)
      .values({ kind: 'interest', identifier: id, ipHash, succeeded: false })
      .returning({ id: authAttempts.id })
    if (!attempt) throw new Error('Interest attempt was not reserved')
    return { allowed: true }
  })
}

export async function recordAttempt(
  kind: Kind,
  identifier: string | null | undefined,
  succeeded: boolean,
): Promise<string | null> {
  try {
    const ipHash = await clientIpHash()
    const id = identifier?.toLowerCase().trim() || null

    const [inserted] = await db
      .insert(authAttempts)
      .values({ kind, identifier: id, ipHash, succeeded })
      .returning({ id: authAttempts.id })

    if (succeeded && id) {
      // A correct password clears the slate, so one bad afternoon does not
      // follow a volunteer around for the rest of the window.
      await db
        .delete(authAttempts)
        .where(
          and(
            eq(authAttempts.kind, kind),
            eq(authAttempts.ipHash, ipHash),
            eq(authAttempts.identifier, id),
            eq(authAttempts.succeeded, false),
          ),
        )
    }

    // Opportunistic prune; keeps the table from growing without a cron.
    if (Math.random() < 0.02) {
      await db
        .delete(authAttempts)
        .where(lt(authAttempts.createdAt, new Date(Date.now() - 24 * 60 * 60 * 1000)))
    }

    return inserted?.id ?? null
  } catch (error) {
    console.error('[rate-limit] failed to record attempt:', redactEmails(error))
    return null
  }
}

/**
 * A registration that actually went out should not spend the shared-IP budget.
 *
 * The row is recorded as a failure up front, before the mail send, so a burst
 * of in-flight submits still counts. Once this one succeeded, flip that same
 * row. `checkRateLimit` counts every registration against the email and only
 * the still-failed rows against the IP.
 */
export async function noteSuccessfulRegistration(attemptId: string | null): Promise<void> {
  if (!attemptId) return
  try {
    await db
      .update(authAttempts)
      .set({ succeeded: true })
      .where(and(eq(authAttempts.id, attemptId), eq(authAttempts.kind, 'register')))
  } catch (error) {
    console.error('[rate-limit] failed to note successful registration:', redactEmails(error))
  }
}

/** Used by `scripts/clear-lockout.ts` to let an admin release someone early. */
export async function clearAttempts(identifier: string): Promise<number> {
  const id = identifier.toLowerCase().trim()
  const deleted = await db
    .delete(authAttempts)
    .where(eq(authAttempts.identifier, id))
    .returning({ id: authAttempts.id })
  return deleted.length
}
