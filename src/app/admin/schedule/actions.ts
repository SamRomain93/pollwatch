'use server'

import { revalidatePath } from 'next/cache'
import { adminAction, type ActionResult } from '@/lib/admin/action'
import { readApplyForm, readScheduleForm, applyInput, scheduleDraft } from '@/lib/scheduling/input'
import type { Draft, Review } from '@/lib/scheduling/planner'
import { commitChange, previewChange } from '@/lib/scheduling/storage'
import { deliverScheduleNotices, verifyNoticeReadiness, type NoticeOutcome } from '@/lib/scheduling/notices'
import { SetupError } from '@/lib/setup/sites'

export type PreviewResult = ActionResult<{ receipt: string; draft: Draft; review: Review }>
export type ApplyResult = ActionResult<NoticeOutcome>

const preview = adminAction('schedule.preview', 'setup.manage', scheduleDraft,
  async (ctx, draft): Promise<PreviewResult> => {
    try {
      const value = await previewChange(ctx, draft)
      return { ok: true, data: { ...value, draft } }
    } catch (error) {
      if (error instanceof SetupError) return { ok: false, message: error.message }
      throw error
    }
  }, { audit: false })

const apply = adminAction('schedule.apply', 'setup.manage', applyInput, async (ctx, input) => {
  try {
    const saved = await commitChange(ctx, input.draft, input.receipt, verifyNoticeReadiness)
    const delivery = await deliverScheduleNotices(saved.notices)
    revalidatePath('/admin/schedule')
    revalidatePath('/admin/setup')
    revalidatePath('/polling-locations', 'layout')
    revalidatePath('/my-shifts')
    revalidatePath('/')
    const { accepted, failed, skipped } = delivery
    const message = accepted + failed + skipped
      ? `Schedule saved. Email accepted: ${accepted}; failed or not confirmed: ${failed}; skipped: ${skipped}.`
      : 'Schedule saved. No volunteers needed a notice.'
    return {
      ok: true as const, message, data: delivery,
      audit: { subject: saved.subject, detail: { reason: `Email accepted: ${accepted}; failed or not confirmed: ${failed}; skipped: ${skipped}.` } },
    }
  } catch (error) {
    if (error instanceof SetupError) return { ok: false as const, message: error.message }
    throw error
  }
})

export async function previewSchedule(_previous: PreviewResult | null, form: FormData): Promise<PreviewResult> {
  return preview(readScheduleForm(form))
}

export async function applySchedule(_previous: ApplyResult | null, form: FormData): Promise<ApplyResult> {
  return apply(readApplyForm(form))
}
