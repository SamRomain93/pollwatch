'use server'

import { revalidatePath } from 'next/cache'

import { getSessionUser } from '@/lib/auth/session'
import { isUuid } from '@/lib/integrations/http'
import { digestKey, newKey } from '@/lib/integrations/keys'
import { scopes, type Scope } from '@/lib/integrations/scopes'
import { create, revoke } from '@/lib/integrations/store'

export type IssueState = { key?: string; message?: string }

export async function issueKey(form: FormData): Promise<IssueState> {
  const user = await getSessionUser()
  if (user?.role !== 'owner') return { message: 'Only the owner can manage integrations.' }
  const rawLabel = form.get('label')
  const label = typeof rawLabel === 'string' ? rawLabel.trim() : ''
  const submitted = [...new Set(form.getAll('scope'))]
  if (!label || label.length > 80 || /[\x00-\x1f\x7f]/.test(label)) return { message: 'Enter a label of 1–80 characters.' }
  if (!submitted.length || submitted.some((scope) => !scopes.includes(scope as Scope))) {
    return { message: 'Choose at least one available read scope.' }
  }

  const key = newKey()
  try {
    if (!await create(user.userId, label, submitted as Scope[], digestKey(key))) {
      return { message: 'Only the owner can manage integrations.' }
    }
  } catch {
    return { message: 'Could not issue the key. Try again.' }
  }
  revalidatePath('/admin/integrations')
  return { key }
}

export async function revokeKey(form: FormData): Promise<void> {
  const user = await getSessionUser()
  if (user?.role !== 'owner') return
  const id = form.get('id')
  if (typeof id !== 'string' || !isUuid(id)) return
  await revoke(user.userId, id)
  revalidatePath('/admin/integrations')
}
