import { PageHeader, PageShell } from '@/components/ui'
import { requireUser } from '@/lib/auth/dal'
import { getBrand, getBrandOverrides } from '@/lib/brand'
import { Training } from '@/lib/brand/training'

export const metadata = { title: 'Field guide' }

export default async function Guide() {
  await requireUser('/guide')
  const [brand, overrides] = await Promise.all([getBrand(), getBrandOverrides()])
  const legacyContact = overrides.email ? '' : process.env.GUIDE_CONTACT?.trim()
  return (
    <PageShell width="narrow">
      <PageHeader title="Field guide" eyebrow="For signed-in volunteers" />
      <Training text={brand.trainingText} url={brand.trainingUrl} />
      <div className="space-y-6 text-base leading-relaxed">
        <p>Before you travel, confirm your designation, training and check-in procedure with the organizer. A shift reservation is not permission to enter a polling location.</p>
        <p>Follow election officials’ instructions. Respect ballot secrecy, do not interfere with voting, and do not record voter information here.</p>
        <p>If you cannot attend, release your shift and alert the coordinator. Ask the coordinator for the applicable written rules and reporting procedure.</p>
        <p className="break-words"><strong>Coordinator:</strong> {legacyContact || <a href={`mailto:${brand.email}`} className="text-accent underline underline-offset-4">{brand.email}</a>}</p>
      </div>
    </PageShell>
  )
}
