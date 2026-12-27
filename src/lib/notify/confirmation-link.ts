/**
 * Whether a confirmation link can still be opened.
 *
 * Unused and unexpired is the only row that would let someone finish signing
 * up. Anything else (nothing stored, already used, or past its 7 days) has to
 * be replaced before a message can carry a working link.
 */
export function needsFreshConfirmationLink(
  link: { usedAt: Date | null; expiresAt: Date } | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!link) return true
  if (link.usedAt) return true
  return link.expiresAt.getTime() <= now.getTime()
}
