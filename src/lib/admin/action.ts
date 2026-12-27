import 'server-only'

import { revalidatePath } from 'next/cache'
import type { z } from 'zod'

import type { Capability } from '@/lib/auth/capabilities'
import { getAdminContext, type AdminContext } from '@/lib/auth/dal'
import { recordFormRejection } from '@/lib/forms/rejections'

import { writeAudit, type AuditDetail } from './audit'

/**
 * The single way to declare an admin mutation.
 *
 * Server Actions are public HTTP endpoints. A permission check that lives in the
 * component rendering the button is worth nothing — the endpoint is reachable
 * with a hand-made request whether or not the button was drawn. So every
 * mutation re-derives its own context here, from the session cookie, never from
 * anything the caller supplied and never from a closure captured at render time.
 */

export type ActionResult<T = undefined> =
  { ok: true; message?: string; data?: T } | { ok: false; message: string; field?: string }

/**
 * One message for every refusal: not signed in, wrong role, and target outside
 * your scope all read identically.
 *
 * Distinguishing them would turn each mutation into an oracle — feed it ids
 * until the message changes and you have enumerated which volunteers exist in a
 * city you cannot see.
 */
export const DENIED: ActionResult<never> = {
  ok: false,
  message: 'You do not have access to that.',
}

export type Handler<I, T> = (
  ctx: AdminContext,
  input: I,
) => Promise<
  ActionResult<T> & {
    audit?: { subject?: { type: string; id?: string | null }; detail?: AuditDetail }
  }
>

function firstIssue(error: z.ZodError): { message: string; field?: string } {
  const issue = error.issues[0]
  return {
    message: issue?.message ?? 'That did not look right.',
    field: issue?.path[0]?.toString(),
  }
}

function revalidateAdmin() {
  revalidatePath('/admin')
  revalidatePath('/admin/coverage')
  revalidatePath('/admin/volunteers')
  revalidatePath('/admin/users')
}

export type AdminActionOptions = {
  /**
   * Set false for read-only actions. The audit trail exists to answer "who
   * changed what"; a lookup that fires on every keystroke would bury real
   * changes under thousands of rows and make the Activity page useless.
   * Capability and scope are still enforced exactly the same way.
   */
  audit?: boolean
}

export function adminAction<S extends z.ZodType, T>(
  action: string,
  capability: Capability,
  schema: S,
  handler: Handler<z.output<S>, T>,
  options: AdminActionOptions = {},
) {
  const shouldAudit = options.audit ?? true

  return async (raw: unknown): Promise<ActionResult<T>> => {
    const ctx = await getAdminContext()
    if (!ctx) return DENIED

    if (!ctx.can(capability)) {
      // A refusal is always recorded, even for reads: someone repeatedly
      // reaching for a capability they lack is the signal worth keeping.
      await writeAudit(ctx, action, 'denied', undefined, { reason: `missing ${capability}` })
      return DENIED
    }

    // Parse before the handler. Without this, an id that is not a UUID reaches
    // Postgres and raises 22P02 as an unhandled 500 rather than a result object.
    const parsed = schema.safeParse(raw)
    if (!parsed.success) {
      // Same reason as the public form: a captain repeatedly unable to save is
      // a rule that needs looking at, not a person who needs to try harder.
      await recordFormRejection(action, parsed.error)
      return { ok: false, ...firstIssue(parsed.error) }
    }

    try {
      const result = await handler(ctx, parsed.data)

      // Recorded on the way out whatever happened. A denial is the highest-signal
      // row this table can hold — a captain repeatedly failing to reach another
      // city is exactly what someone should be able to notice later — so writing
      // it only on success would lose the half worth keeping.
      if (shouldAudit || !result.ok) {
        await writeAudit(
          ctx,
          action,
          result.ok ? 'allowed' : 'denied',
          result.audit?.subject,
          result.audit?.detail,
        )
      }

      if (result.ok && shouldAudit) revalidateAdmin()
      // Never redirect() from here: inside a Server Action that throws
      // NEXT_REDIRECT, which is a navigation instruction, not a refusal.
      return result
    } catch {
      // A driver exception can contain the full query, including submitted personal data.
      console.error(`[admin:${action}] Operation failed`)
      return { ok: false, message: 'Something went wrong. Try again.' }
    }
  }
}
