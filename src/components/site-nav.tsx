'use client'

import Image from 'next/image'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useState } from 'react'

import { UserMenu } from '@/components/user-menu'

const NAV = [
  { href: '/', label: 'Home' },
  { href: '/interest', label: 'Interest list' },
  { href: '/polling-locations', label: 'Polling Locations' },
  { href: '/instructions', label: 'Instructions' },
  { href: '/contact', label: 'Contact' },
] as const

type Props = {
  name: string
  jurisdiction: string
  logo: string | null
  signedInAs: string | null
  isAdmin: boolean
  /** Plain-language rank, shown in the user menu so people know what they hold. */
  roleLabel: string | null
}

export function SiteNav({ name, jurisdiction, logo, signedInAs, isAdmin, roleLabel }: Props) {
  const pathname = usePathname()
  const [open, setOpen] = useState(false)

  const isCurrent = (href: string) =>
    href === '/' ? pathname === '/' : pathname.startsWith(href)

  // Signed in, the account links live in the user menu instead, which keeps the
  // main bar to the pages anyone would browse.
  //
  // The Poll Watcher Guide is members only (the page itself calls requireUser),
  // so its link only appears once someone is signed in.
  const links = [
    ...NAV,
    ...(signedInAs
      ? [{ href: '/guide', label: 'Guide' } as const]
      : [{ href: '/sign-in', label: 'Sign In' } as const]),
  ]

  // The mobile sheet has no room for a second menu, so it lists everything.
  const mobileLinks = [
    ...links,
    ...(signedInAs
      ? ([
          { href: '/help', label: 'Help & FAQ' },
          { href: '/my-shifts', label: 'My Shifts' },
          ...(isAdmin ? [{ href: '/admin', label: 'Admin' }] : [{ href: '/availability', label: 'My availability' }]),
        ] as const)
      : [{ href: '/help', label: 'Help' } as const]),
  ]

  // A full-screen menu covers the page. Lock the body so the list behind it
  // cannot scroll under a thumb that's trying to pick a link.
  useEffect(() => {
    if (!open) return
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previous
    }
  }, [open])

  return (
    <header className="border-b border-line bg-surface pt-[env(safe-area-inset-top)]">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <Link href="/" className="flex min-h-11 min-w-0 items-center gap-2">
          {logo && <Image unoptimized src={logo} alt="" width={40} height={40} className="size-10 shrink-0 object-contain" />}
          <span className="min-w-0">
            <span title={name} className="block truncate text-base font-semibold tracking-tight">{name}</span>
            <span title={jurisdiction} className="block truncate text-xs uppercase tracking-widest text-subtle">{jurisdiction}</span>
          </span>
        </Link>

        <div className="hidden shrink-0 items-center gap-3 lg:flex">
          <nav aria-label="Main">
            <ul className="flex items-center gap-1">
              {links.map((link) => (
                <li key={link.href}>
                  <Link
                    href={link.href}
                    aria-current={isCurrent(link.href) ? 'page' : undefined}
                    className={`inline-flex min-h-11 items-center rounded-md px-3 text-sm transition-colors ${
                      isCurrent(link.href)
                        ? 'bg-accent-soft font-semibold text-accent'
                        : 'text-muted hover:bg-surface-muted hover:text-foreground'
                    }`}
                  >
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>

          {signedInAs && (
            <UserMenu username={signedInAs} isAdmin={isAdmin} roleLabel={roleLabel ?? ''} />
          )}
        </div>

        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls="mobile-nav"
          className="inline-flex min-h-11 items-center rounded-md border border-line-strong px-4 text-base font-medium shrink-0 lg:hidden"
        >
          {open ? 'Close' : 'Menu'}
        </button>
      </div>

      {open && (
        <nav
          id="mobile-nav"
          aria-label="Main"
          className="fixed inset-0 z-50 flex flex-col bg-surface pt-[env(safe-area-inset-top)] lg:hidden"
        >
          <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
            <p className="min-w-0 text-lg font-semibold tracking-tight">{name}</p>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="inline-flex min-h-11 items-center rounded-md border border-line-strong px-4 text-base font-medium shrink-0"
            >
              Close
            </button>
          </div>
          <ul className="flex-1 overflow-y-auto px-4 py-2">
            {mobileLinks.map((link) => (
              <li key={link.href}>
                <Link
                  href={link.href}
                  onClick={() => setOpen(false)}
                  aria-current={isCurrent(link.href) ? 'page' : undefined}
                  className={`flex min-h-14 items-center rounded-md px-3 text-lg ${
                    isCurrent(link.href)
                      ? 'bg-accent-soft font-semibold text-accent'
                      : 'text-foreground'
                  }`}
                >
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
          <div className="border-t border-line p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="inline-flex min-h-12 w-full items-center justify-center rounded-md bg-accent text-base font-semibold text-white"
            >
              Close menu
            </button>
          </div>
        </nav>
      )}
    </header>
  )
}
