import type { Metadata } from 'next'
import Link from 'next/link'
import { getInstallationState } from '@/lib/installation/runtime'
import { OwnerForm } from './owner-form'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Install', robots: { index: false, follow: false } }

export default async function InstallPage() {
  const state = await getInstallationState()
  return (
    <section className="mx-auto grid max-w-lg gap-5 px-4 py-10 sm:px-6">
      <div>
        <p className="text-sm font-medium text-muted">Installation</p>
        <h1 className="mt-2 text-3xl font-bold">{state === 'needs-owner' ? 'Create the first owner' : 'Set up PollWatcher'}</h1>
      </div>
      {state === 'needs-owner' ? <OwnerForm /> : state === 'installed' ? (
        <p>This installation is already set up. <Link className="underline" href="/sign-in">Sign in</Link> to continue.</p>
      ) : (
        <p>Browser setup is not available. Ask the server operator to complete the installation checklist and check the server logs.</p>
      )}
    </section>
  )
}
