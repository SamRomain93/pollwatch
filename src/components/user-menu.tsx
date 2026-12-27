'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'

import { signOut } from '@/app/sign-in/actions'

/**
 * Who you are signed in as, and the things you do to your own account.
 *
 * Sign out previously existed only on My Shifts and inside the admin area, so a
 * volunteer looking at a location page had no way to leave. Help lives here
 * rather than in the main navigation because it answers "what can *I* do with
 * this?" — which depends on who is asking.
 */
export function UserMenu({
  username,
  isAdmin,
  roleLabel,
}: {
  username: string
  isAdmin: boolean
  roleLabel: string
}) {
  const [open, setOpen] = useState(false)
  const container = useRef<HTMLDivElement>(null)

  // Close on an outside click or Escape. Attached only while open, so there is
  // no listener running for the majority of the time the page is on screen.
  useEffect(() => {
    if (!open) return

    const onPointerDown = (event: PointerEvent) => {
      if (!container.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }

    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  return (
    <div ref={container} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="menu"
        className="flex min-h-11 items-center gap-2 rounded-md border border-line px-3 py-2 text-sm text-muted transition-colors hover:border-line-strong hover:text-foreground"
      >
        <span className="max-w-32 truncate font-medium">{username}</span>
        <span aria-hidden className="text-xs">
          ▾
        </span>
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 z-50 mt-2 w-60 overflow-hidden rounded-lg border border-line bg-surface shadow-lg"
        >
          <p className="border-b border-line px-4 py-3 text-xs text-subtle">
            Signed in as <span className="font-medium text-foreground">{username}</span>
            <span className="mt-0.5 block">{roleLabel}</span>
          </p>

          <ul className="py-1">
            <li>
              <MenuLink href="/help" onNavigate={() => setOpen(false)}>
                Help &amp; FAQ
              </MenuLink>
            </li>
            <li>
              <MenuLink href="/guide" onNavigate={() => setOpen(false)}>
                Poll watcher guide
              </MenuLink>
            </li>
            <li>
              <MenuLink href="/my-shifts" onNavigate={() => setOpen(false)}>
                My shifts
              </MenuLink>
            </li>
            {!isAdmin && (
              <li>
                <MenuLink href="/availability" onNavigate={() => setOpen(false)}>
                  My availability
                </MenuLink>
              </li>
            )}
            {isAdmin && (
              <li>
                <MenuLink href="/admin" onNavigate={() => setOpen(false)}>
                  Admin
                </MenuLink>
              </li>
            )}
          </ul>

          <form action={signOut} className="border-t border-line">
            <button
              type="submit"
              role="menuitem"
              className="block w-full px-4 py-3 text-left text-sm text-muted transition-colors hover:bg-surface-muted hover:text-foreground"
            >
              Sign out
            </button>
          </form>
        </div>
      )}
    </div>
  )
}

function MenuLink({
  href,
  onNavigate,
  children,
}: {
  href: string
  onNavigate: () => void
  children: React.ReactNode
}) {
  return (
    <Link
      href={href}
      role="menuitem"
      onClick={onNavigate}
      className="block px-4 py-3 text-sm text-muted transition-colors hover:bg-surface-muted hover:text-foreground"
    >
      {children}
    </Link>
  )
}
