import 'server-only'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'

import { adminAction, DENIED } from '@/lib/admin/action'
import { saveBrand, type AssetEdits } from '@/lib/brand'
import { BRAND_FIELDS, parseBrandFields } from '@/lib/brand/profile'
import { RASTER_KINDS, validateRaster } from '@/lib/brand/raster'

export const updateBrand = adminAction(
  'brand.update',
  'content.edit',
  z.instanceof(FormData),
  async (ctx, form) => {
    if (ctx.role !== 'owner') return DENIED
    const profile = parseBrandFields(Object.fromEntries(BRAND_FIELDS.map((field) => [field, form.get(field)])))
    if (!profile.ok) return profile

    const assets: AssetEdits = {}
    for (const kind of RASTER_KINDS) {
      const remove = form.get(`remove-${kind}`) === 'yes'
      const upload = form.get(kind)
      // A multipart decoder may name an unselected file input "blob".
      const empty = upload instanceof File && upload.size === 0 && (!upload.name || upload.type === 'application/octet-stream')
      const submitted = upload !== null && !empty
      if (remove && submitted) return { ok: false, field: kind, message: 'Upload a new image or remove the current one, not both.' }
      if (remove) assets[kind] = null
      else if (submitted) {
        if (!(upload instanceof File)) return { ok: false, field: kind, message: 'Choose a PNG file.' }
        try {
          assets[kind] = await validateRaster(upload, kind)
        } catch (error) {
          return { ok: false, field: kind, message: error instanceof Error ? error.message : 'The image could not be read.' }
        }
      }
    }

    await saveBrand(profile.values, assets, ctx.user.userId)
    revalidatePath('/', 'layout')
    return { ok: true, message: 'Branding saved.', audit: { subject: { type: 'site_content' } } }
  },
)