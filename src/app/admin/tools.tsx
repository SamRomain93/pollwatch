'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import type { Section } from '@/lib/admin/navigation'

export function AdminTools({groups}:{groups: Section[]}) {
  const path=usePathname()
  const link=(item:Section['links'][number])=><Link href={item.href} prefetch={false} key={item.href}
    aria-current={path===item.href ? 'page':undefined}
    className="flex min-h-11 items-center rounded-md px-2 py-2 text-sm font-medium hover:bg-background hover:underline aria-[current=page]:bg-accent-soft aria-[current=page]:font-semibold">
    {item.label}
  </Link>
  return <nav aria-label="Administration" className="mx-auto max-w-6xl px-4 pb-3 sm:px-6">
    <div className="flex flex-wrap gap-x-3 border-t border-line pt-2">{groups[0].links.map(link)}</div>
    <details key={path} className="group">
      <summary className="w-fit min-h-11 cursor-pointer rounded-md px-2 py-3 text-sm font-semibold text-accent">All admin tools</summary>
      <div className="grid grid-cols-1 gap-3 py-3 sm:grid-cols-2 lg:grid-cols-4">
        {groups.map(group=><div className="min-w-0" key={group.title}>
          <p className="mb-1 px-2 text-xs font-bold uppercase tracking-wider text-muted">{group.title}</p>
          {group.links.map(link)}
        </div>)}
      </div>
    </details>
  </nav>
}
