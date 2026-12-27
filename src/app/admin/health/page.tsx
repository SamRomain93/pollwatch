import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { requireUser } from '@/lib/auth/dal'
import { getInstallationHealth } from '@/lib/installation/runtime'
import { mfaConfiguration } from '@/lib/auth/mfa-crypto'
import { getPolicy } from '@/lib/policy'
import { permitsCollection, permitsMinimalInterest } from '@/lib/policy/model'
import { emailSetup } from '@/lib/notify/email'
import { confirmationAlertDestination } from '@/lib/notify/alert-recipient'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Installation health' }

export default async function HealthPage() {
  const user = await requireUser('/admin/health')
  if (user.role !== 'owner') notFound()

  const health = await getInstallationHealth()
  const { schema } = health
  const policy = schema.kind === 'ready' ? await getPolicy() : null
  const { health: mfa } = mfaConfiguration()
  const mail = emailSetup()
  const alert = confirmationAlertDestination()
  return (
    <section className="mx-auto grid max-w-3xl gap-5 px-4 py-10 sm:px-6">
      <h1 className="text-3xl font-bold">Installation health</h1>
      <p className="text-muted">
        Checks are read-only. No mail or other external tests are triggered here.
      </p>
      <dl className="grid gap-x-4 gap-y-3 rounded-md border border-line p-5 sm:grid-cols-[max-content_1fr]">
        <dt className="font-semibold">Migration history</dt>
        <dd>{schema.kind === 'ready' ? 'Verified' : schema.kind}</dd>
        {(schema.kind === 'ready' || schema.kind === 'upgrade-required') && (
          <>
            <dt className="font-semibold">Migrations applied</dt>
            <dd>
              {schema.applied} of {schema.expected}
            </dd>
          </>
        )}
        {schema.kind === 'ready' && (
          <>
            <dt className="font-semibold">Latest migration</dt>
            <dd>{schema.latest}</dd>
          </>
        )}
        <dt className="font-semibold">Database transport</dt>
        <dd>
          {health.localDatabaseTransport
            ? 'Local TCP without TLS'
            : 'Certificate verification required'}
        </dd>
        <dt className="font-semibold">Installation origin</dt>
        <dd>{health.siteOriginConfigured ? 'Configured' : 'Not configured for setup'}</dd>
        <dt className="font-semibold">Setup token</dt>
        <dd>{health.setupSecretPresent ? 'Still set — remove from server settings' : 'Not set'}</dd>
        <dt className="font-semibold">Upgrade permission</dt>
        <dd>
          {health.upgradePermissionEnabled
            ? 'Enabled. Remove after the tested upgrade.'
            : 'Disabled'}
        </dd>
        <dt className="font-semibold">Admin two-factor</dt>
        <dd>
          {mfa === 'ready'
            ? 'Required'
            : mfa === 'disabled'
              ? 'Not required for new accounts'
              : 'Check private MFA settings'}
        </dd>
        <dt className="font-semibold">Mail configuration</dt>
        <dd>
          {!mail.ok
            ? 'Check private mail settings'
            : mail.provider === 'console'
              ? 'Local preview only'
              : 'Mapping validated. Delivery not tested.'}
        </dd>
        <dt className="font-semibold">Confirmation alerts</dt>
        <dd>
          {!mail.ok || mail.provider === 'console' || !alert
            ? 'Check server mail settings. No live alert destination is ready.'
            : alert.detailed
              ? 'Detailed alerts. Verify that only authorized organizers can read that mailbox.'
              : 'Service notices only. Check that the reply or sender mailbox is monitored.'}
        </dd>
        <dt className="font-semibold">Privacy review</dt>
        <dd>{policy?.reviewed ? 'Recorded' : 'Required before collecting data'}</dd>
        <dt className="font-semibold">Registration</dt>
        <dd>{permitsCollection(policy) ? 'Enabled, subject to election signups' : 'Closed'}</dd>
        <dt className="font-semibold">Interest list</dt>
        <dd>{permitsMinimalInterest(policy) ? 'Open' : 'Closed'}</dd>
      </dl>
      <h2 className="text-xl font-bold">Before opening enrollment</h2>
      <ol className="list-decimal space-y-3 pl-5">
        <li>
          <Link className="underline" href="/account/security">
            Protect administrator access
          </Link>{' '}
          and rehearse a restore of your private backup.
        </li>
        <li>
          Confirm{' '}
          <Link className="underline" href="/admin/brand">
            branding, contacts and mail text
          </Link>
          . Test activation and reminders with your own provider in a test installation.
        </li>
        <li>
          Set{' '}
          <Link className="underline" href="/admin/retention">
            retention
          </Link>{' '}
          and review{' '}
          <Link className="underline" href="/admin/policy">
            privacy, terms, eligibility and fields
          </Link>
          .
        </li>
        <li>
          <Link className="underline" href="/admin/setup">
            Import an election
          </Link>{' '}
          with enrollment closed. Review{' '}
          <Link className="underline" href="/admin/schedule">
            coverage, hours and exceptions
          </Link>{' '}
          before opening it.
        </li>
      </ol>
    </section>
  )
}
