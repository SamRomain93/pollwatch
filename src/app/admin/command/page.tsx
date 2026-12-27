import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { requireCapability } from '@/lib/auth/dal'
import { CommandConsole } from './console'
import './print.css'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Election command center', robots: { index: false, follow: false } }

export default async function CommandPage() {
  const { user, scope } = await requireCapability('users.manage')
  if (scope.kind !== 'county') redirect('/admin')
  // Deliberately ship an empty shell: Next's client router must never retain a staffing RSC payload.
  return <CommandConsole key={user.userId} viewerId={user.userId} />
}
