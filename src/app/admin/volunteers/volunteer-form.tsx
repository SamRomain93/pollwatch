'use client'

import { useRouter } from 'next/navigation'
import { useState, useTransition, type FormEvent } from 'react'
import { createVolunteer, updateVolunteer } from '@/app/admin/actions'
import { IntakeAttestations, IntakeFields } from '@/app/register/intake-fields'
import { Alert, Button, Card } from '@/components/ui'
import type { IntakeFormConfig } from '@/lib/policy/model'

export function VolunteerForm({ config, volunteer, allowedCities }: {
  config: IntakeFormConfig
  volunteer?: { id: string; values: Record<string, string>; emailLocked: boolean }
  allowedCities: string[] | null
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const cities = allowedCities?.length ? [...new Set([...(volunteer?.values.city ? [volunteer.values.city] : []), ...allowedCities])] : null

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const payload = Object.fromEntries(new FormData(event.currentTarget))
    startTransition(async () => {
      try {
        const result = volunteer ? await updateVolunteer({ ...payload, volunteerId: volunteer.id }) : await createVolunteer(payload)
        setErrors(!result.ok && result.field ? { [result.field]: result.message } : {})
        setNotice({ tone: result.ok ? 'success' : 'error', text: result.message ?? 'Saved.' })
        if (result.ok) {
          if (!volunteer) router.push('/admin/volunteers')
          router.refresh()
        }
      } catch {
        setNotice({ tone: 'error', text: 'Could not save the volunteer. Try again.' })
      }
    })
  }

  return (
    <form onSubmit={submit} className="space-y-6">
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
      <Card>
        <fieldset className="space-y-5" disabled={pending}>
          <legend className="sr-only">Volunteer details</legend>
          <IntakeFields config={config} values={volunteer?.values} errors={errors} emailLocked={volunteer?.emailLocked} cities={cities} editing={!!volunteer} />
          {!volunteer && <IntakeAttestations config={config} errors={errors} paper />}
        </fieldset>
      </Card>
      <div className="form-actions flex flex-wrap gap-3">
        <Button type="submit" disabled={pending}>{pending ? 'Saving…' : volunteer ? 'Save changes' : 'Add volunteer'}</Button>
        <Button type="button" variant="secondary" onClick={() => router.push('/admin/volunteers')}>Cancel</Button>
      </div>
    </form>
  )
}
