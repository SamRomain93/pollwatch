"use server"

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { ownCrewAccess } from '@/lib/crew/access'
import { finishOwnRegistration, writeAvailability, writeInvitePreference } from '@/lib/crew/availability-store'
import { idSchema, REQUEST_CLOSED } from '@/lib/crew/store'
import { MAX_WINDOWS } from '@/lib/crew/workflow'
import { canCollect } from '@/lib/policy'
import { COLLECTION_CLOSED } from '@/lib/policy/model'
import { nextElection } from '@/lib/queries/elections'
import { redactEmails } from '@/lib/redact'
import type { RegisterState } from '@/app/register/actions'

export type AvailabilityState = { error?: string; message?: string }

async function mutate(handler: (actor: NonNullable<Awaited<ReturnType<typeof ownCrewAccess>>>) => Promise<AvailabilityState>) {
  try {
    const actor = await ownCrewAccess()
    if (!actor) return { error: 'Sign in with an active volunteer account.' }
    const result = await handler(actor)
    if (!result.error) { revalidatePath('/availability'); revalidatePath('/admin/crew') }
    return result
  } catch (error) {
    console.error('[crew volunteer action]', redactEmails(error))
    return { error: 'Your changes could not be saved. Refresh and try again.' }
  }
}

export async function saveAvailability(_previous: AvailabilityState, form: FormData): Promise<AvailabilityState> {
  return mutate(async actor => {
    if (!(await canCollect())) return { error: REQUEST_CLOSED }
    const election = idSchema.safeParse(form.get('electionId'))
    const fields = ['day', 'start', 'end'].map(name => form.getAll(name))
    const [days, starts, ends] = fields
    if (!election.success || days.length > MAX_WINDOWS || days.length !== starts.length || days.length !== ends.length ||
      fields.flat().some(x => typeof x !== 'string' || x.length > 10 || /[,\r\n]/.test(x))) {
      return { error: 'Choose an election and enter a date, start time and end time for each window.' }
    }
    const lines = days.map((day, i) => [day, starts[i], ends[i]]).filter(values => values.some(Boolean)).map(values => values.join(','))
    return writeAvailability(actor, election.data, lines.join('\n'))
  })
}

export async function saveEmailPreference(_previous: AvailabilityState, form: FormData): Promise<AvailabilityState> {
  return mutate(async actor => {
    const enabled = z.enum(['enable', 'disable']).safeParse(form.get('operation'))
    if (!enabled.success) return { error: 'Choose whether to receive election invitation emails.' }
    if (enabled.data === 'enable' && !(await canCollect())) return { error: REQUEST_CLOSED }
    if (enabled.data === 'enable' && form.get('consent') !== 'on') return { error: 'Check the consent box to enable invitation emails.' }
    return writeInvitePreference(actor, enabled.data === 'enable')
  })
}

export async function completeRegistration(_previous: RegisterState, form: FormData): Promise<RegisterState> {
  const fail = (message: string): RegisterState => ({ status: 'error', errors: { _form: message } })
  try {
    const actor = await ownCrewAccess()
    if (!actor?.email) return fail('Sign in with your confirmed volunteer email.')
    const election = await nextElection()
    if (!election) return fail(COLLECTION_CLOSED)
    if (form.get('electionId') !== election.id) return fail('The election changed. Reload the registration form and try again.')
    const result = await finishOwnRegistration(actor, election.id, form)
    if (!result.ok) return { status: 'error', errors: result.errors, values: result.values }
    revalidatePath('/availability')
    revalidatePath('/admin/crew')
    return { status: 'sent', message: 'Volunteer registration completed.' }
  } catch {
    // Database errors can include the volunteer's submitted answers.
    console.error('[crew registration] Save failed')
    return fail('Your registration could not be saved. Refresh and try again.')
  }
}
