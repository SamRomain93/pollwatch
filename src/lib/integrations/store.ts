import 'server-only'

import { sql } from 'drizzle-orm'

import { db } from '@/lib/db'
import type { Scope } from './scopes'

// Drizzle leaves timestamptz values from raw execute() calls as PostgreSQL text.
export type RawRow<T> = { [K in keyof T]: T[K] extends Date ? string : T[K] }

type KeyRow = {
  id: string; label: string; scopes: Scope[]; expiresAt: string;
  revokedAt: string | null; expired: boolean;
}

export async function list(ownerId: string) {
  return (await db.execute<KeyRow>(sql`
    SELECT k.id, k.label, k.scopes, k.expires_at AS "expiresAt",
           k.revoked_at AS "revokedAt", k.expires_at <= now() AS expired
    FROM public.integration_api_keys k JOIN public.users u ON u.id = ${ownerId}::uuid
    WHERE u.role = 'owner' AND u.is_active AND k.expires_at > now() - interval '30 days'
    ORDER BY k.revoked_at IS NOT NULL OR k.expires_at <= now(), k.created_at DESC, k.id
  `)).rows.map(row => ({ ...row, expiresAt: new Date(row.expiresAt) }))
}

export async function create(ownerId: string, label: string, scopes: Scope[], digest: string) {
  const grants = sql.join(scopes.map((scope) => sql`${scope}`), sql`, `)
  const rows = await db.execute(sql`
    INSERT INTO public.integration_api_keys (issued_by, label, scopes, token_hash)
    SELECT id, ${label}, ARRAY[${grants}]::text[], ${digest}
    FROM public.users WHERE id = ${ownerId}::uuid AND role = 'owner' AND is_active
    FOR SHARE
    RETURNING id
  `)
  return rows.rows.length === 1
}

export async function revoke(ownerId: string, keyId: string) {
  await db.execute(sql`
    UPDATE public.integration_api_keys SET revoked_at = now()
    WHERE id = ${keyId}::uuid AND revoked_at IS NULL
      AND EXISTS (SELECT 1 FROM public.users WHERE id = ${ownerId}::uuid AND role = 'owner' AND is_active FOR SHARE)
  `)
}

export async function findScopes(digest: string) {
  const result = await db.execute<{ scopes: Scope[] }>(sql`
    SELECT k.scopes FROM public.integration_api_keys k
    JOIN public.users u ON u.id = k.issued_by AND u.role = 'owner' AND u.is_active
    WHERE k.token_hash = ${digest} AND k.revoked_at IS NULL AND k.expires_at > now()
  `)
  return result.rows[0]?.scopes ?? null
}

export type Election = {
  id: string; slug: string; name: string; kind: string; electionDate: string;
  earlyVotingStart: string | null; earlyVotingEnd: string | null; shiftSignupsOpen: boolean;
}
export type Site = {
  id: string; slug: string; name: string; kind: string; street: string;
  city: string; state: string; postalCode: string | null;
}
export type Coverage = {
  election: string; shifts: number; primaryCapacity: number; primaryFilled: number;
  backupCapacity: number; backupFilled: number;
}

export async function readElections(after: string | null, limit: number) {
  return (await db.execute<Election>(sql`
    SELECT id, slug, name, kind, to_char(election_date, 'YYYY-MM-DD') AS "electionDate",
           to_char(early_voting_start, 'YYYY-MM-DD') AS "earlyVotingStart",
           to_char(early_voting_end, 'YYYY-MM-DD') AS "earlyVotingEnd",
           shift_signups_open AS "shiftSignupsOpen"
    FROM public.elections
    WHERE is_active AND (${after}::uuid IS NULL OR id > ${after}::uuid)
    ORDER BY id LIMIT ${limit}
  `)).rows
}

export async function readSites(election: string, after: string | null, limit: number) {
  return (await db.execute<Site>(sql`
    SELECT DISTINCT l.id, l.slug, l.name, l.kind, l.street, l.city, l.state, l.postal_code AS "postalCode"
    FROM public.elections e JOIN public.shifts s ON s.election_id = e.id
    JOIN public.locations l ON l.id = s.location_id
    WHERE e.slug = ${election} AND e.is_active AND (${after}::uuid IS NULL OR l.id > ${after}::uuid)
    ORDER BY l.id LIMIT ${limit}
  `)).rows
}

export async function readCoverage(election: string) {
  const result = await db.execute<Coverage>(sql`
    SELECT e.slug AS election, totals.shifts,
           totals.primary_capacity AS "primaryCapacity", totals.backup_capacity AS "backupCapacity",
           filled.primary_filled AS "primaryFilled", filled.backup_filled AS "backupFilled"
    FROM public.elections e
    CROSS JOIN LATERAL (
      SELECT count(*)::int AS shifts, coalesce(sum(s.primary_capacity),0)::int AS primary_capacity,
             coalesce(sum(s.backup_capacity),0)::int AS backup_capacity
      FROM public.shifts s WHERE s.election_id = e.id
    ) totals
    CROSS JOIN LATERAL (
      SELECT (count(*) FILTER (WHERE a.slot = 'primary'))::int AS primary_filled,
             (count(*) FILTER (WHERE a.slot = 'backup'))::int AS backup_filled
      FROM public.shifts s JOIN public.shift_assignments a ON a.shift_id = s.id
      WHERE s.election_id = e.id AND a.attendance <> 'no_show'
    ) filled
    WHERE e.slug = ${election} AND e.is_active
  `)
  return result.rows[0] ?? null
}
