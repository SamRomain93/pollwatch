'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { adminAction } from '@/lib/admin/action'
import { savePolicy } from '@/lib/policy'
import { INTAKE_FIELDS, MAX_QUESTIONS, permitsCollection, permitsMinimalInterest, policyDraftSchema } from '@/lib/policy/model'

type PolicyResult = { ok?: boolean; message?: string }
const update = adminAction('policy.update', 'content.edit', z.object({
  expectedRevision: z.uuid().nullable(), draft: policyDraftSchema,
}), async (ctx, { expectedRevision, draft }) => {
  if (draft.registrationOpen && !permitsCollection(draft)) return {
    ok: false, message: 'To open volunteer intake, complete the jurisdiction and contact, review and publish the notices, and enter eligibility and registration consent wording.',
  }
  if (draft.interestOpen && !permitsMinimalInterest(draft)) return {
    ok: false, message: 'To open the minimal interest list, complete the jurisdiction and contact and review both notices.',
  }
  if (!(await savePolicy(draft, expectedRevision, ctx.user.userId))) return {
    ok: false, message: 'The policy was edited elsewhere. Reload and review it before saving.',
  }
  return { ok: true, message: 'Intake policy saved.', audit: { subject: { type: 'intake-policy' } } }
})

export async function saveIntakePolicy(_state: PolicyResult, form: FormData): Promise<PolicyResult> {
  const questions = []
  for (let i = 0; i < MAX_QUESTIONS; i++) {
    const key = `question.${i}.`
    if (!form.has(`${key}id`)) continue
    questions.push({ id: form.get(`${key}id`), label: form.get(`${key}label`), mode: form.get(`${key}mode`), kind: form.get(`${key}kind`) })
  }
  const result = await update({
    expectedRevision: form.get('policyRevision') || null,
    draft: {
      preset: form.get('preset'), jurisdiction: form.get('jurisdiction'), contactEmail: form.get('contactEmail'),
      reviewed: form.get('reviewed') === 'on', registrationOpen: form.get('registrationOpen') === 'on', interestOpen: form.get('interestOpen') === 'on',
      privacyNotice: form.get('privacyNotice'), terms: form.get('terms'), eligibilityText: form.get('eligibilityText'),
      registrationConsent: form.get('registrationConsent'), smsConsent: form.get('smsConsent'), questions,
      fields: Object.fromEntries(INTAKE_FIELDS.map((key) => [key, form.get(`field.${key}`)])),
    },
  })
  if (result.ok) {
    for (const path of ['/admin/policy', '/admin/designation', '/register', '/interest', '/privacy', '/terms']) revalidatePath(path)
  }
  return { ok: result.ok, message: result.message }
}
