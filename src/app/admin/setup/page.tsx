import Link from 'next/link'
import { Card, PageHeader, PageShell } from '@/components/ui'
import { requireCapability } from '@/lib/auth/dal'
import { getBrand } from '@/lib/brand'
import { emailSetup } from '@/lib/notify/email'
import { listElections } from '@/lib/queries/elections'
import { ELECTION_TZ } from '@/lib/time'
import { EmailGuide } from './email-guide'
import { Builder, Enrollment } from './builder'
import { LocationStateProvider } from './locations'

export const metadata = { title: 'Election setup' }

export default async function SetupPage() {
  await requireCapability('setup.manage')
  const [events, brand] = await Promise.all([listElections(), getBrand()])
  const mail = emailSetup()
  return (
    <PageShell>
      <PageHeader
        eyebrow="Owner tools"
        title="Election setup"
        lede={`Import polling sites and build your ${brand.term} schedule. Sign-ups stay closed until you open them.`}
      />
      <nav aria-label="Launch checklist" className="mb-7 grid gap-3 rounded-xl border border-line bg-surface p-4 text-sm sm:grid-cols-3">
        <div><strong>1. Build your schedule</strong><p className="mt-1 text-muted">Use the form below. Times are in {ELECTION_TZ}. No mail service is needed to plan.</p></div>
        <div><strong>2. Review your site</strong><p className="mt-1 text-muted"><Link href="/admin/brand" className="text-accent underline">Edit {brand.name}</Link> and <Link href="/admin/policy" className="text-accent underline">set local rules and privacy notices</Link>.</p></div>
        <div><strong>3. Open registration</strong><p className="mt-1 text-muted"><Link href="/admin/health" className="text-accent underline">Check service status</Link>, test email, then enable intake and open your election here.</p></div>
      </nav>
      <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_19rem]">
        <div className="min-w-0">
          <h2 className="mb-3 text-xl font-semibold">Upcoming elections</h2>
          {events.length ? (
            <ul className="divide-y divide-line rounded-xl border border-line bg-surface px-4">
              {events.map((e) => (
                <li key={e.id} className="flex flex-wrap items-center justify-between gap-3 py-4">
                  <div className="min-w-0">
                    <h3 className="break-words font-semibold">{e.name}</h3>
                    <p className="text-sm text-muted">
                      {e.electionDate} · {e.totalSlots} slots ·{' '}
                      {e.shiftSignupsOpen ? 'Open' : 'Closed'}
                    </p>
                  </div>
                  <Enrollment id={e.id} name={e.name} open={e.shiftSignupsOpen} />
                </li>
              ))}
            </ul>
          ) : (
            <p>No upcoming elections. Start with the form below.</p>
          )}
          <LocationStateProvider state={brand.state}><Builder /></LocationStateProvider>
          <EmailGuide />
        </div>
        <aside className="min-w-0 space-y-4 lg:sticky lg:top-6">
          <Card>
            <h2 className="font-semibold">Organization</h2>
            <p className="mt-2 break-words text-muted">
              {brand.name}
              <br />
              {[brand.jurisdiction, brand.state].filter(Boolean).join(', ')}
              <br />
              {brand.email}
              <br />
              {ELECTION_TZ}
            </p>
            <p className="mt-3 text-sm text-muted">
              Set public details before importing. Keep the same time zone after adding shifts.
            </p>
          </Card>
          <Card>
            <h2 className="font-semibold">Email setup</h2>
            <p className="mt-2 break-words font-medium">
              {mail.ok ? mail.provider : 'Configuration needed'}
            </p>
            <p className="mt-1 text-sm text-muted">{mail.detail}</p>
            {mail.ok && mail.provider !== 'console' && (
              <p className="mt-1 text-sm text-muted">
                Attachments: {mail.attachments ? 'mapped' : 'not mapped'}
              </p>
            )}
            <p className="mt-3 text-sm text-muted">
              Configure your email service in the server environment. Run{' '}
              <code>npm run email:check</code> to validate it.{' '}
              <a className="text-accent underline" href="#email-guide">
                Choose a service or map an API
              </a>
              .
            </p>
          </Card>
          <Card>
            <h2 className="font-semibold">Before opening sign-ups</h2>
            <ol className="mt-2 list-decimal space-y-2 pl-5 text-sm text-muted">
              <li>Confirm the jurisdiction, dates, deadlines and location sheet.</li>
              <li>Review eligibility, privacy and site wording.</li>
              <li>Check transactional email and test an activation with a test account.</li>
            </ol>
          </Card>
        </aside>
      </div>
    </PageShell>
  )
}
