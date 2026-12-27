import 'server-only'

import { eq, inArray } from 'drizzle-orm'
import { cache } from 'react'

import { db } from '@/lib/db'
import { siteContent } from '@/lib/db/schema'

import { parseBrandFields, resolveBrand, type BrandOverrides, type PublicBrand } from './profile'
import { RASTER_KINDS, rasterDataUrl, type RasterKind } from './raster'

// Private storage keys, not part of the generic wording editor's allowlist.
const PROFILE_KEY = 'brand.profile.v1'
const IMAGE_KEYS = { logo: 'brand.logo.png.v1', favicon: 'brand.favicon.png.v1' } as const
const PRIVATE_KEYS = [PROFILE_KEY, ...Object.values(IMAGE_KEYS)] as const

async function readPrivate(keys: readonly (typeof PRIVATE_KEYS)[number][]) {
  const rows = await db.select({ key: siteContent.key, value: siteContent.value })
    .from(siteContent).where(inArray(siteContent.key, keys))
  return new Map(rows.map((row) => [row.key, row.value]))
}

async function publicRead(keys: readonly (typeof PRIVATE_KEYS)[number][]) {
  try {
    return await readPrivate(keys)
  } catch {
    // Fresh installs and maintenance windows still get the build defaults.
    return new Map<string, string>()
  }
}

function loadProfile(value: string | undefined): BrandOverrides {
  if (!value || value.length > 24_000) return {}
  try {
    const raw: unknown = JSON.parse(value)
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
    const result = parseBrandFields(raw as Record<string, unknown>)
    if (result.ok) return result.values
    // Historic profiles could accept a short local number. Keep the rest of
    // the verified identity editable rather than breaking all public pages.
    if (result.field === 'phone') {
      const withoutNumber = parseBrandFields({ ...raw, phone: '' })
      if (withoutNumber.ok) return withoutNumber.values
    }
    return {}
  } catch {
    return {}
  }
}

export const getBrandOverrides = cache(async () => loadProfile((await publicRead([PROFILE_KEY])).get(PROFILE_KEY)))

export const getBrandProfile = cache(async () => resolveBrand(await getBrandOverrides()))

/** Get the current public identity; does not expose editable mail copy or assets. */
export const getBrand = cache(async (): Promise<PublicBrand> => {
  const { name, jurisdiction, state, email, phone, precinctLookupUrl, siteDomain,
    term, termPlural, accent, darkAccent, trainingText, trainingUrl } = await getBrandProfile()
  return { name, jurisdiction, state, email, phone, precinctLookupUrl, siteDomain,
    term, termPlural, accent, darkAccent, trainingText, trainingUrl }
})

function loadAssets(rows: Map<string, string>): Record<RasterKind, string | null> {
  return {
    logo: rasterDataUrl(rows.get(IMAGE_KEYS.logo), 'logo'),
    favicon: rasterDataUrl(rows.get(IMAGE_KEYS.favicon), 'favicon'),
  }
}

export const getBrandAssets = cache(async () => loadAssets(await publicRead(Object.values(IMAGE_KEYS))))

/** An editor must not suggest that an unreachable store is actually empty. */
export async function getBrandEditor() {
  const rows = await readPrivate(PRIVATE_KEYS)
  return { values: loadProfile(rows.get(PROFILE_KEY)), assets: loadAssets(rows) }
}

export type AssetEdits = Partial<Record<RasterKind, string | null>>

/** A profile and any image changes are saved together. Unchanged images are not rewritten. */
export async function saveBrand(overrides: BrandOverrides, assets: AssetEdits, ownerId: string) {
  const result = parseBrandFields(overrides)
  if (!result.ok) throw new Error('Invalid brand profile.')
  const rows: Array<{ key: (typeof PRIVATE_KEYS)[number]; value: string | null }> = [
    { key: PROFILE_KEY, value: Object.keys(result.values).length ? JSON.stringify(result.values) : null },
  ]
  for (const kind of RASTER_KINDS) {
    const value = assets[kind]
    if (value === undefined) continue
    if (value !== null && !rasterDataUrl(value, kind)) throw new Error('Invalid brand image.')
    rows.push({ key: IMAGE_KEYS[kind], value })
  }

  await db.transaction(async (tx) => {
    const now = new Date()
    for (const { key, value } of rows) {
      if (value === null) await tx.delete(siteContent).where(eq(siteContent.key, key))
      else await tx.insert(siteContent).values({ key, value, updatedBy: ownerId, updatedAt: now })
        .onConflictDoUpdate({
          target: siteContent.key,
          set: { value, updatedBy: ownerId, updatedAt: now },
        })
    }
  })
}
