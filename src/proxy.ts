import { NextResponse, type NextRequest } from 'next/server'

/**
 * Optimistic route protection.
 *
 * Next.js 16 renamed `middleware` to `proxy`. This runs on every matched route
 * including prefetches, so it only checks whether a session cookie is *present*
 * — no database lookup. Real enforcement is in the Data Access Layer
 * (`requireUser` / `requireVolunteer` / `requireAdmin`), which each page and
 * Server Action calls for itself. This is a redirect convenience, not a gate.
 */

const PROTECTED_PREFIXES = ['/my-shifts', '/admin', '/guide']

export function proxy(request: NextRequest) {
  // CVE-2026-111497: refuse Brotli-encoded request bodies before anything decodes them.
  // Vercel's WAF blocks known exploitation attempts at the edge and Vercel patches the managed
  // runtime; this removes the reachable path inside the app. gzip and plain bodies are untouched,
  // and browsers do not Brotli-compress request bodies by default.
  const contentEncoding = (request.headers.get("content-encoding") || "").trim().toLowerCase()
  if (/(^|,)\s*(?:x-)?br\s*(,|$)/.test(contentEncoding)) {
    return new NextResponse(
      "Brotli-encoded request bodies are not accepted. Send the body uncompressed or gzip encoded.\n",
      {
        status: 415,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "no-store",
          Vary: "Content-Encoding",
        },
      },
    )
  }

  const { pathname } = request.nextUrl

  const isProtected = PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  )
  if (!isProtected) return NextResponse.next()

  if (request.cookies.get('pw_session')) return NextResponse.next()

  const signIn = new URL('/sign-in', request.nextUrl)
  signIn.searchParams.set('next', pathname)
  return NextResponse.redirect(signIn)
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg).*)"],
}
