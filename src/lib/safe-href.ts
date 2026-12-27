/**
 * URL allowlist for any href whose value did not come from a code review.
 *
 * Markdown links used to be safe by construction: `src/content/instructions.md`
 * ships in the repo, so a `javascript:` URL would have had to survive a pull
 * request. Once wording is editable through the admin UI that guarantee is gone,
 * and React does not help — it renders `javascript:` hrefs with nothing more
 * than a development-mode warning, and this site's CSP allows `unsafe-inline`,
 * which is exactly what permits them to run.
 *
 * Deliberately an allowlist. A denylist of `javascript:`/`data:`/`vbscript:`
 * loses to `java\tscript:`, leading whitespace, and control characters, all of
 * which browsers strip before dispatching the scheme.
 */

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:', 'mailto:', 'tel:'])

/**
 * Returns the href when it is safe to render, or null when the caller should
 * fall back to plain text. Relative (`/x`) and fragment (`#x`) links are always
 * fine — they cannot carry a scheme.
 */
export function safeHref(raw: string): string | null {
  // Browsers ignore leading/trailing C0 whitespace when parsing a URL scheme,
  // so strip it before deciding rather than after.
  const href = raw.trim()
  if (href === '') return null
  if (href.startsWith('/') || href.startsWith('#')) return href

  // A bare "example.com/x" has no scheme and would otherwise be treated as a
  // relative path; that is harmless, so allow it through unchanged.
  if (!/^[a-z][a-z0-9+.-]*:/i.test(href)) return href

  try {
    return ALLOWED_PROTOCOLS.has(new URL(href).protocol) ? href : null
  } catch {
    // Unparseable means we cannot prove it is safe.
    return null
  }
}

/** True when a link should open in a new tab — off-site only. */
export function isExternalHref(href: string): boolean {
  return /^https?:\/\//i.test(href)
}
