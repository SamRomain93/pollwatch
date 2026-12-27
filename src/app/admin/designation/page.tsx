import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { Button, INPUT_CLASS, PageHeader, PageShell } from '@/components/ui'
import { requireCapability } from '@/lib/auth/dal'
import { getPolicy } from '@/lib/policy'
import { availableDesignationFields, DESIGNATION_FIELDS, designationDefault } from '@/lib/policy/designation'
import { canExportDesignation, designationElections } from '@/lib/policy/designation-data'

export const metadata: Metadata = { title: 'Designation export' }

export default async function DesignationPage() {
  const ctx = await requireCapability('users.manage')
  if (!canExportDesignation(ctx)) redirect('/admin')
  const policy = await getPolicy()
  if (!policy?.reviewed) return <PageShell><PageHeader title="Designation export" lede="The owner must review the intake policy before designation files can be exported." /></PageShell>
  const elections = await designationElections()
  const available = availableDesignationFields(policy)
  return <PageShell>
    <PageHeader title="Designation export" lede="Download actual assignments for one election, using the fields and labels your receiving authority asks for. This file is not an official designation or certification." />
    {!elections.length ? <p>No active elections are available.</p> : <form method="post" action="/admin/designation/download" className="space-y-6">
      <input type="hidden" name="policyRevision" value={policy.revision} />
      <label className="block max-w-lg">Election
        <select name="electionId" className={INPUT_CLASS} required defaultValue="">
          <option value="">Choose an election</option>
          {elections.map((election) => <option key={election.id} value={election.id}>{election.name} — {election.date}</option>)}
        </select>
      </label>
      <label className="flex items-center gap-3"><input type="checkbox" name="includeBackups" className="size-5" /> Include backup assignments as well as primary assignments</label>
      <fieldset className="space-y-3">
        <legend className="font-semibold">Columns</legend>
        <p className="text-sm text-muted">Select columns, change their headings if needed, and give each selected column a different position. Lower numbers appear first. Home details hidden in the intake policy are unavailable.</p>
        {available.map((field, index) => <div key={field} className="grid items-end gap-3 rounded-lg border border-line p-3 sm:grid-cols-[1fr_1fr_8rem]">
          <label className="flex min-h-11 items-center gap-3"><input type="checkbox" name="field" value={field} defaultChecked={designationDefault(field)} className="size-5" /> {DESIGNATION_FIELDS[field]}</label>
          <label className="text-sm">Heading <span className="sr-only">for {DESIGNATION_FIELDS[field]}</span><input name={`label.${field}`} defaultValue={DESIGNATION_FIELDS[field]} maxLength={80} className={INPUT_CLASS} /></label>
          <label className="text-sm">Position <span className="sr-only">for {DESIGNATION_FIELDS[field]}</span><input name={`order.${field}`} type="number" min={1} max={available.length} defaultValue={index + 1} className={INPUT_CLASS} /></label>
        </div>)}
      </fieldset>
      <div className="flex flex-wrap gap-3"><Button type="submit" name="format" value="xlsx">Download Excel</Button><Button type="submit" name="format" value="csv" variant="secondary">Download CSV</Button></div>
    </form>}
  </PageShell>
}
