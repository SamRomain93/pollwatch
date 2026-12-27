'use client'

import Image from 'next/image'
import { useActionState, useState } from 'react'

import { Alert, Button, Card } from '@/components/ui'
import type { ActionResult } from '@/lib/admin/action'
import { BRAND_LIMITS, BODY_TOKENS, DEFAULT_BRAND, SUBJECT_TOKENS, type BrandField, type BrandOverrides } from '@/lib/brand/profile'
import type { RasterKind } from '@/lib/brand/raster'

const GROUPS = [
  { title: 'Organization', fields: ['name', 'jurisdiction', 'state', 'email', 'phone', 'precinctLookupUrl', 'siteDomain', 'term', 'termPlural'] },
  { title: 'Colors and images', fields: ['accent', 'darkAccent'] },
  { title: 'Training', fields: ['trainingText', 'trainingUrl'] },
  { title: 'Confirmation and reminder email', fields: ['confirmationSubject', 'confirmationBody', 'reminderSubject', 'reminderBody'] },
] as const satisfies ReadonlyArray<{ title: string; fields: readonly BrandField[] }>

const LABELS: Record<BrandField, string> = {
  name: 'Organization name', jurisdiction: 'Jurisdiction', state: 'State or region code',
  email: 'Public contact email', phone: 'Public contact number', precinctLookupUrl: 'Precinct lookup URL',
  siteDomain: 'Display domain', term: 'Volunteer role (singular)', termPlural: 'Volunteer role (plural)',
  accent: 'Light-mode accent', darkAccent: 'Dark-mode accent',
  trainingText: 'Training instructions', trainingUrl: 'Training URL',
  confirmationSubject: 'Confirmation subject', confirmationBody: 'Confirmation introduction',
  reminderSubject: 'Reminder subject prefix', reminderBody: 'Reminder message',
}

const HINTS: Partial<Record<BrandField, string>> = {
  phone: 'Optional. Use ten digits including the area code, with or without +1.',
  precinctLookupUrl: 'Use HTTPS or /contact.',
  siteDomain: 'For display only, e.g. polls.example.test. This does not change links in email or the trusted site address.',
  term: 'Use a singular role such as election observer.',
  termPlural: 'Use the matching plural, such as election observers.',
  accent: 'Six-digit hex. Choose a dark accent with at least 4.5:1 contrast on light surfaces.',
  darkAccent: 'Six-digit hex. Choose a light accent with at least 4.5:1 contrast on dark surfaces.',
  trainingText: 'Plain text shown in Instructions and the signed-in Field guide. Do not enter private information.',
  trainingUrl: 'HTTPS. This link is public.',
  confirmationBody: 'Replaces the introduction. The account setup steps, activation link, and expiry stay in the email.',
  reminderBody: 'Replaces the opening for scheduled volunteers and follows the fixed safety notice for backups. Shift details and the My shifts link stay in the email.',
  reminderSubject: 'The date, time, and backup marker are appended automatically when applicable.',
}

const inputStyle = 'mt-2 block w-full rounded-md border border-line-strong bg-background px-3 py-2 text-foreground'
const assetsInfo = [
  { kind: 'logo', label: 'Logo', description: 'PNG up to 96 KB and 1024 pixels on either side. Wide or square artwork works best.' },
  { kind: 'favicon', label: 'Favicon', description: 'PNG up to 24 KB and 128 pixels on either side. Use a square icon.' },
] as const

export function BrandEditor({ action, values, assets }: {
  action: (previous: ActionResult | null, data: FormData) => Promise<ActionResult>
  values: BrandOverrides
  assets: Record<RasterKind, string | null>
}) {
  const [result, submit, pending] = useActionState(action, null)
  const [draft, setDraft] = useState(values)
  const errorField = result && !result.ok ? result.field : undefined

  function field(field: BrandField) {
    const id = `brand-${field}`
    const controls = {
      id, name: field, maxLength: BRAND_LIMITS[field],
      value: draft[field] ?? '',
      placeholder: DEFAULT_BRAND[field] || undefined,
      'aria-invalid': errorField === field || undefined,
      'aria-describedby': [HINTS[field] ? `${id}-hint` : '', errorField === field ? 'brand-error' : ''].filter(Boolean).join(' ') || undefined,
    }
    const multiline = field === 'trainingText' || field.endsWith('Body')
    return (
      <div key={field} className={multiline ? 'sm:col-span-2' : undefined}>
        <label htmlFor={id} className="text-sm font-medium">{LABELS[field]}</label>
        {multiline ? (
          <textarea {...controls} rows={4} className={inputStyle} onChange={(e) => setDraft({ ...draft, [field]: e.currentTarget.value })} />
        ) : (
          <input {...controls} type={field === 'email' ? 'email' : field === 'phone' ? 'tel' : 'text'}
            inputMode={['siteDomain', 'precinctLookupUrl', 'trainingUrl'].includes(field) ? 'url' : undefined}
            className={inputStyle} onChange={(e) => setDraft({ ...draft, [field]: e.currentTarget.value })} />
        )}
        {HINTS[field] && <p id={`${id}-hint`} className="mt-1 text-sm text-muted">{HINTS[field]}</p>}
      </div>
    )
  }

  return (
    <form action={submit} className="space-y-6">
      {GROUPS.map((group) => (
        <Card key={group.title}>
          <fieldset disabled={pending}>
            <legend className="mb-4 text-lg font-semibold">{group.title}</legend>
            {group.title === 'Confirmation and reminder email' && (
              <p className="mb-4 text-sm text-muted">
                Use plain text. Subject placeholders: {SUBJECT_TOKENS.map((token) => `{{${token}}}`).join(', ')}.
                Body placeholders: {BODY_TOKENS.map((token) => `{{${token}}}`).join(', ')}.
              </p>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              {group.fields.map(field)}
              {group.title === 'Colors and images' && assetsInfo.map(({ kind, label, description }) => (
                <div key={kind}>
                  <label className="text-sm font-medium" htmlFor={`brand-${kind}`}>{label}</label>
                  <input className={inputStyle} id={`brand-${kind}`} name={kind} type="file" accept="image/png,.png"
                    aria-describedby={`brand-${kind}-hint${errorField === kind ? ' brand-error' : ''}`} aria-invalid={errorField === kind || undefined} />
                  <p id={`brand-${kind}-hint`} className="mt-1 text-sm text-muted">{description}</p>
                  {assets[kind] && (
                    <div className="mt-3 flex items-center gap-3">
                      <Image unoptimized src={assets[kind]} alt={`Current ${label.toLowerCase()}`} width={48} height={48} className="size-12 object-contain" />
                      <label className="inline-flex min-h-11 items-center gap-2 text-sm"><input name={`remove-${kind}`} value="yes" type="checkbox" /> Remove current image</label>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </fieldset>
        </Card>
      ))}
      {result?.ok === false && (
        <Alert tone="error"><p id="brand-error" role="alert">{result.message}</p></Alert>
      )}
      <p role="status" className="text-sm text-muted">{result?.ok ? result.message : ''}</p>
      <Button type="submit" disabled={pending}>{pending ? 'Saving…' : 'Save branding'}</Button>
    </form>
  )
}
