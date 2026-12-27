import type { Metadata } from 'next'
import { getBrand } from '@/lib/brand'
import { getPolicy } from '@/lib/policy'
import { InterestSurface } from './interest-surface'

export async function generateMetadata(): Promise<Metadata> {
  const brand = await getBrand()
  return { title: `Next-cycle ${brand.term} interest list` }
}
export const dynamic = 'force-dynamic'

export default async function InterestPage() {
  const [policy, brand] = await Promise.all([getPolicy(), getBrand()])
  return <InterestSurface policy={policy} brand={brand} />
}
