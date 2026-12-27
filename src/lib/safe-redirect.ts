/**
 * Where `?next=` is allowed to send someone after they sign in.
 *
 * Only same-origin relative paths. An open redirect here is worth more to an
 * attacker than it looks: the victim has just typed a password, so a bounce to
 * a copy of this site immediately afterwards is the most convincing moment
 * possible to ask for it again.
 *
 * Rejecting `//host` alone was not enough. Browsers normalise backslashes to
 * forward slashes when parsing a URL, so a leading slash-backslash pair starts
 * with a single `/`, passes a naive check, and is then treated as
 * protocol-relative. Control characters are refused for the same reason — they
 * are stripped before the scheme is parsed, so they can hide the shape of the
 * value from any check that looks at it literally.
 *
 * Its own module so the test exercises this function rather than a copy of it;
 * `sign-in/actions.ts` is `'use server'` and pulls in the database.
 */
export function safeRedirect(next: unknown, fallback = '/polling-locations'): string {
  const value = typeof next === 'string' ? next : ''

  if (!value.startsWith('/')) return fallback
  // Two slash-like characters at the front make it protocol-relative.
  if (/^[/\\]{2}/.test(value)) return fallback
  if (value.includes('\\')) return fallback
  if (/[\u0000-\u001f\u007f]/.test(value)) return fallback

  return value
}
