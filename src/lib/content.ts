import 'server-only'

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { eq, inArray } from 'drizzle-orm'

import { db } from '@/lib/db'
import { siteContent } from '@/lib/db/schema'

import { CONTENT_DEFAULTS, CONTENT_KEYS, type ContentKey } from './content-defaults'

export { CONTENT_KEYS, CONTENT_LABEL, CONTENT_HELP, type ContentKey } from './content-defaults'

/**
 * Reading and writing owner-editable wording.
 *
 * Never imported by `src/lib/notify/templates.ts` or anything under `scripts/`.
 * The invite CLI dynamic-imports the templates under bare `tsx` with no Next
 * context, and pulling a `server-only` module into that chain breaks admin
 * invites with an opaque error — which is the one thing that must keep working
 * when nobody can sign in.
 */

/** The instructions page keeps its repo file as the fallback so it stays diffable. */
async function fileFallback(): Promise<string> {
  try {
    return await readFile(join(process.cwd(), 'src/content/instructions.md'), 'utf8')
  } catch {
    return '# Poll watcher instructions\n\nInstructions are being updated. Please check back shortly.'
  }
}

function assertPublicKey(key: ContentKey) {
  if (!CONTENT_KEYS.includes(key)) throw new Error('Unknown site wording key.')
}

async function defaultFor(key: ContentKey): Promise<string> {
  if (key === 'instructions.body') return fileFallback()
  return CONTENT_DEFAULTS[key]
}

/**
 * One key. Falls back to the compiled-in text when unset — and when the query
 * throws, which matters because the alternative is a blank page.
 */
export async function getContent(key: ContentKey): Promise<string> {
  assertPublicKey(key)
  try {
    const [row] = await db
      .select({ value: siteContent.value })
      .from(siteContent)
      .where(eq(siteContent.key, key))
      .limit(1)
    if (row?.value) return row.value
  } catch {
    console.error('[content] falling back to defaults for', key)
  }
  return defaultFor(key)
}

/** Every key, for the editor. One query rather than one per key. */
export async function getContentMap(): Promise<Record<ContentKey, string>> {
  let stored = new Map<string, string>()
  try {
    const rows = await db.select({ key: siteContent.key, value: siteContent.value }).from(siteContent)
      .where(inArray(siteContent.key, CONTENT_KEYS))
    stored = new Map(rows.map((r) => [r.key, r.value]))
  } catch {
    console.error('[content] falling back to defaults for all keys')
  }

  const entries = await Promise.all(
    CONTENT_KEYS.map(async (key) => [key, stored.get(key) || (await defaultFor(key))] as const),
  )
  return Object.fromEntries(entries) as Record<ContentKey, string>
}

/**
 * Save, or clear back to the default.
 *
 * An empty value deletes the row rather than storing an empty string, so
 * "revert to what the site shipped with" is just clearing the box.
 */
export async function saveContent(key: ContentKey, value: string, userId: string): Promise<void> {
  assertPublicKey(key)
  const trimmed = value.trim()

  if (trimmed === '') {
    await db.delete(siteContent).where(eq(siteContent.key, key))
    return
  }

  await db
    .insert(siteContent)
    .values({ key, value: trimmed, updatedBy: userId, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: siteContent.key,
      set: { value: trimmed, updatedBy: userId, updatedAt: new Date() },
    })
}

/** Which keys differ from what ships in the repo — shown in the editor. */
export async function listOverriddenKeys(): Promise<Set<string>> {
  try {
    const rows = await db.select({ key: siteContent.key }).from(siteContent)
      .where(inArray(siteContent.key, CONTENT_KEYS))
    return new Set(rows.map((r) => r.key))
  } catch {
    return new Set()
  }
}
