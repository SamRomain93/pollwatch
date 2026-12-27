import type { Metadata, Viewport } from 'next'
import Link from 'next/link'
import type { CSSProperties } from 'react'

import { SiteNav } from '@/components/site-nav'
import { ROLE_LABEL, isAdminRole } from '@/lib/auth/capabilities'
import { getSessionUser } from '@/lib/auth/session'
import { getBrand, getBrandAssets } from '@/lib/brand'
import { BrandContactProvider } from '@/lib/brand/contact-context'
import { telHref } from '@/lib/tel'

import './globals.css'

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  colorScheme: 'light dark',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ffffff' },
    { media: '(prefers-color-scheme: dark)', color: '#0c0a09' },
  ],
}

export async function generateMetadata(): Promise<Metadata> {
  const [brand, { favicon }] = await Promise.all([getBrand(), getBrandAssets()])
  return {
    title: { default: brand.name, template: `%s | ${brand.name.replaceAll('%s', '％s')}` },
    description: `Volunteer registration and shift scheduling for ${brand.termPlural}.`,
    robots: { index: false, follow: false },
    ...(favicon ? { icons: { icon: [{ url: favicon, type: 'image/png' }] } } : {}),
  }
}

export default async function RootLayout({ children }: LayoutProps<'/'>) {
  // Reading the session here makes every route dynamic, which is correct for
  // this app: shift availability changes minute to minute during early voting.
  const [user, brand, { logo }] = await Promise.all([getSessionUser(), getBrand(), getBrandAssets()])
  const palette = {
    '--brand-accent-light': brand.accent,
    '--brand-accent-dark': brand.darkAccent,
  } as CSSProperties

  return (
    <html
      lang="en"
      style={palette}
      className="h-full antialiased"
    >
      <body className="flex min-h-full flex-col font-sans">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-foreground focus:px-4 focus:py-2 focus:text-background"
        >
          Skip to content
        </a>

        <SiteNav
          name={brand.name}
          jurisdiction={brand.jurisdiction}
          logo={logo}
          signedInAs={user?.firstName ?? user?.username ?? null}
          isAdmin={Boolean(user && isAdminRole(user.role))}
          roleLabel={user ? ROLE_LABEL[user.role] : null}
        />

        <main id="main" className="flex-1">
          <BrandContactProvider email={brand.email} phone={brand.phone}>
            {children}
          </BrandContactProvider>
        </main>

        <footer className="border-t border-line bg-surface-muted pb-[env(safe-area-inset-bottom)]">
          <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-8 text-sm text-muted sm:flex-row sm:items-center sm:justify-between sm:px-6">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span>{brand.name}</span>
              {brand.siteDomain && <span>{brand.siteDomain}</span>}
              <Link className="underline underline-offset-4" href="/privacy">Privacy notice</Link>
            </p>
            <p className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <a href={`mailto:${brand.email}`} className="inline-flex min-h-11 items-center hover:text-foreground">
                {brand.email}
              </a>
              {brand.phone && (<a href={telHref(brand.phone)} className="inline-flex min-h-11 items-center hover:text-foreground">
                {brand.phone}
              </a>)}
              <Link href="/instructions" className="inline-flex min-h-11 items-center hover:text-foreground">
                Instructions
              </Link>
              <Link href="/help" className="inline-flex min-h-11 items-center hover:text-foreground">
                Help
              </Link>
              <Link href="/contact" className="inline-flex min-h-11 items-center hover:text-foreground">
                Contact
              </Link>
            </p>
          </div>
        </footer>
      </body>
    </html>
  )
}
