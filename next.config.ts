import type { NextConfig } from 'next'

/**
 * Security headers.
 *
 * This site holds volunteer PII behind a session cookie, so the headers worth
 * having are the ones that limit what a successful XSS or a hostile embed can
 * do with it.
 *
 * The CSP allows 'unsafe-inline' for styles because Tailwind and Next.js both
 * inject inline style attributes, and 'unsafe-inline' for scripts because
 * Next.js emits inline bootstrap scripts without a nonce unless every route is
 * dynamic-rendered through middleware. Tightening that to a nonce-based policy
 * is worthwhile but is a behaviour change, not a header change.
 */
const csp = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  // The app talks to its own origin only; no third-party analytics or CDNs.
  "connect-src 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "object-src 'none'",
  ...(process.env.NODE_ENV === 'production' ? ['upgrade-insecure-requests'] : []),
].join('; ')

const nextConfig: NextConfig = {
  poweredByHeader: false,
  ...(process.env.POLLWATCHER_STANDALONE === '1' ? { output: 'standalone' } : {}),
  // Runtime migration checks use the packaged journal and exact SQL bytes.
  outputFileTracingIncludes: { '/*': ['./drizzle/*.sql', './drizzle/meta/_journal.json'] },

  // exceljs writes the admin .xlsx exports. It is a plain Node library with
  // optional dependencies; loading it from node_modules at runtime is simpler
  // and more reliable than bundling it.
  serverExternalPackages: ['exceljs'],

  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: csp },
          // Clickjacking: nobody should be framing a shift signup page.
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          // Volunteer addresses are in here; do not leak them to embedded content.
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=(), interest-cohort=()',
          },
          {
            key: 'Strict-Transport-Security',
            value: 'max-age=63072000; includeSubDomains; preload',
          },
        ],
      },
      {
        source: '/install',
        headers: [{ key: 'Cache-Control', value: 'no-store, max-age=0' }],
      },
      {
        // Admin exports (xlsx/CSV) contain the full volunteer roster. Keep them out of
        // any shared or intermediary cache.
        source: '/admin/:path*',
        headers: [{ key: 'Cache-Control', value: 'no-store, max-age=0' }],
      },
    ]
  },
}

export default nextConfig
