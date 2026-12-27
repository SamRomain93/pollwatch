import type { Metadata } from 'next'
import { PageHeader, PageShell } from '@/components/ui'
import { requireCapability } from '@/lib/auth/dal'
import { getBrand } from '@/lib/brand'
import { getPolicy } from '@/lib/policy'
import { createDraft, permitsCollection, permitsMinimalInterest } from '@/lib/policy/model'
import { PolicyEditor } from './policy-editor'

export const metadata: Metadata = { title: 'Intake and privacy policy' }

export default async function PolicyPage() {
  await requireCapability('content.edit')
  const [policy, brand] = await Promise.all([getPolicy(), getBrand()])
  // Carry the public identity over, not a private user or a legal determination.
  const draft = policy ?? {
    ...createDraft(), jurisdiction: [brand.jurisdiction, brand.state].filter(Boolean).join(', '),
    contactEmail: brand.email,
    registrationConsent: `I agree that ${brand.name} may use the information I submit to manage my registration, schedule shifts and contact me about my assignments.`,
  }
  return <PageShell>
    <PageHeader title="Intake and privacy policy" lede="Set what this installation collects and publish the notices people will see before submitting. Both intake paths start closed." />
    <p className="mb-6 text-sm text-muted">Volunteer intake: <strong>{permitsCollection(policy) ? 'enabled (public registration also needs an open election)' : 'paused'}</strong> · Minimal interest: <strong>{permitsMinimalInterest(policy) ? 'open' : 'paused'}</strong></p>
    <PolicyEditor key={policy?.revision ?? 'new'} draft={draft} revision={policy?.revision ?? null} />
  </PageShell>
}
