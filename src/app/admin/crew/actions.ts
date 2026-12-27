"use server"

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { countyCrewAccess } from '@/lib/crew/access'
import { updateAttendance, updateQualification } from '@/lib/crew/crew-mutations'
import { confirmImport, previewImport } from '@/lib/crew/import-store'
import { CSV_LIMIT, type ImportRow } from '@/lib/crew/imports'
import { sendCrewInvites } from '@/lib/crew/invitations'
import { idSchema, REQUEST_CLOSED } from '@/lib/crew/store'
import { attendanceActions, MAX_INVITES, qualificationActions } from '@/lib/crew/workflow'
import { canCollect } from '@/lib/policy'
import { POLICY_CHANGED } from '@/lib/policy/model'
import type { SessionUser } from '@/lib/auth/session'

export type CrewState = { error?: string; message?: string }
export type ImportState = CrewState & { rows?: ImportRow[]; receipt?: string | null; source?: string }

async function mutate<T extends CrewState>(handler: (actor: SessionUser) => Promise<T>): Promise<T | CrewState> {
  try {
    const actor = await countyCrewAccess()
    if (!actor) return { error: 'You do not have access to county crew management.' }
    if (!(await canCollect())) return { error: REQUEST_CLOSED }
    return await handler(actor.user)
  } catch {
    // Database errors can include bound CSV text or other personal data.
    console.error('[crew action] Operation failed')
    return { error: 'The operation could not be completed. Refresh before retrying.' }
  }
}

export async function importPreview(_previous: ImportState, form: FormData): Promise<ImportState> {
  return mutate(async actor => {
    const revision = idSchema.safeParse(form.get('policyRevision'))
    if (!revision.success) return { error: POLICY_CHANGED }
    const upload = form.get('file')
    if (!upload || typeof upload === 'string' || !upload.size || upload.size > CSV_LIMIT) return { error: 'Choose a UTF-8 CSV of 80 KB or less.' }
    let source: string
    try { source = new TextDecoder('utf-8', { fatal: true }).decode(await upload.arrayBuffer()) }
    catch { return { error: 'The file could not be decoded. Export it as UTF-8 CSV.' } }
    const result = await previewImport(actor, source, revision.data)
    if ('error' in result) return { error: result.error }
    return { rows: result.rows, receipt: result.receipt,
      source: result.receipt ? Buffer.from(source).toString('base64') : undefined }
  })
}

export async function importConfirm(_previous: CrewState, form: FormData): Promise<CrewState> {
  return mutate(async actor => {
    const receipt = idSchema.safeParse(form.get('receipt'))
    const revision = idSchema.safeParse(form.get('policyRevision'))
    const source = form.get('source')
    if (!receipt.success || typeof source !== 'string' || form.get('attested') !== 'on') {
      return { error: 'Preview the CSV and attest to the original email-invitation consent.' }
    }
    if (!revision.success) return { error: POLICY_CHANGED }
    if (source.length > Math.ceil(CSV_LIMIT / 3) * 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(source)) return { error: 'Preview the CSV again.' }
    const result = await confirmImport(actor, Buffer.from(source, 'base64').toString('utf8'), receipt.data, revision.data)
    if ('error' in result) return { error: result.error }
    revalidatePath('/admin/crew')
    return { message: `${result.created} imported; ${result.skipped} skipped. No accounts were created and no email was sent.` }
  })
}

export async function inviteSelected(_previous: CrewState, form: FormData): Promise<CrewState> {
  return mutate(async actor => {
    const election = idSchema.safeParse(form.get('electionId'))
    const ids = z.array(idSchema).min(1).max(MAX_INVITES).safeParse(form.getAll('volunteerIds'))
    if (!election.success || !ids.success || form.get('attested') !== 'on') {
      return { error: `Choose an election and 1–${MAX_INVITES} volunteers, then confirm sending.` }
    }
    const counts = await sendCrewInvites(actor, election.data, [...new Set(ids.data)])
    revalidatePath('/admin/crew')
    return { message: `${counts.accepted} accepted by provider, ${counts.simulated} simulated, ${counts.skipped} skipped, ${counts.unconfirmed} unconfirmed. Provider acceptance does not prove delivery.` }
  })
}

export async function setQualification(_previous: CrewState, form: FormData): Promise<CrewState> {
  return mutate(async actor => {
    const input = z.object({ volunteerId: idSchema, electionId: idSchema, operation: z.enum(qualificationActions) })
      .safeParse(Object.fromEntries(form))
    if (!input.success) return { error: 'Choose a volunteer, election and qualification action.' }
    const result = await updateQualification(actor, input.data.volunteerId, input.data.electionId, input.data.operation)
    if (!result.error) { revalidatePath('/admin/crew'); revalidatePath('/availability') }
    return result
  })
}

export async function setAttendance(_previous: CrewState, form: FormData): Promise<CrewState> {
  return mutate(async actor => {
    const input = z.object({ assignmentId: idSchema, electionId: idSchema, operation: z.enum([...attendanceActions, 'retry-fill']) })
      .safeParse(Object.fromEntries(form))
    if (!input.success) return { error: 'Choose an assignment and attendance action.' }
    const result = await updateAttendance(actor, input.data.assignmentId, input.data.electionId, input.data.operation)
    if (!('error' in result)) {
      revalidatePath('/admin/crew')
      revalidatePath('/admin/coverage')
      revalidatePath('/my-shifts')
      revalidatePath('/availability')
    }
    return result
  })
}
