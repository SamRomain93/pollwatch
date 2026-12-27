'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { adminAction, type ActionResult } from '@/lib/admin/action'
import { applyErasure, erasure, limits, planErasure, saveLimits, target, type Receipt } from '@/lib/admin/retention'

const options = z.discriminatedUnion('op', [
  z.object({op:z.literal('save'), settings:limits}),
  z.object({op:z.literal('preview'), email:target}),
  z.object({op:z.literal('erase'), proof:erasure}),
])
const run = adminAction<typeof options,Receipt>('records.retention','setup.manage',options, async (ctx, input) => {
  const owner = ctx.user.userId
  try {
    if (input.op === 'preview') {
      const plan = await planErasure(owner,input.email)
      return {ok:true,data:plan,audit:{detail:{subject:'Preview'}}}
    }
    if (input.op === 'save') {
      await saveLimits(owner,input.settings)
      revalidatePath('/admin/retention')
      return {ok:true,message:'Retention policy saved.',audit:{detail:{subject:'Update policy'}}}
    }
    const {volunteers, interests} = await applyErasure(owner,input.proof.receipt,input.proof.email)
    const message = `Deleted ${volunteers} volunteer records and ${interests} interest records.`
    revalidatePath('/admin/retention')
    revalidatePath('/admin/interests')
    return {ok:true,message,audit:{detail:{subject:message}}}
  } catch { return {ok:false,message:'Deletion or policy change could not be confirmed. Review a fresh preview before retrying.'} }
})

export async function retentionAction(_last: ActionResult<Receipt> | null,form:FormData) {
  const op = form.get('op')
  if (op === 'save') return run({op,settings:{
    interests: Number(form.get('interests') || NaN), volunteers:Number(form.get('volunteers') || NaN),
    automatic:form.get('automatic') === 'on',
  }})
  const email = form.get('mode') === 'policy' ? undefined : (form.get('email') ?? '')
  if (op === 'erase') return run({op,proof:{email,receipt:form.get('receipt'),confirm:form.get('confirm')}})
  return run({op,email})
}
