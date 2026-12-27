import { and, eq, inArray } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import * as schema from '../db/schema'
import type { Schedule } from './schedule'
import { SetupError } from './sites'

const { elections, locations, locationPrecincts, shifts } = schema

// Only the explicit file importer may revisit a cycle. No import can move an
// existing assignment or change a site that another election already uses.
export async function install(
  db: NodePgDatabase<typeof schema>,
  plan: Schedule,
  mode: 'new' | 'repeat',
) {
  return db.transaction(async (tx) => {
    const locationIds = new Map<string, string>()
    for (const kind of ['early_voting', 'election_day'] as const) {
      const sites = plan.sites[kind]
      if (!sites.length) continue
      const added = await tx
        .insert(locations)
        .values(
          sites.map((site) => ({
            kind,
            slug: site.slug,
            name: site.name,
            street: site.street,
            city: site.city,
            state: site.state,
            postalCode: site.postalCode,
          })),
        )
        .onConflictDoNothing({ target: [locations.kind, locations.slug] })
        .returning({ id: locations.id })
      const fresh = new Set(added.map((r) => r.id))
      const found = await tx
        .select()
        .from(locations)
        .where(
          and(
            eq(locations.kind, kind),
            inArray(
              locations.slug,
              sites.map((s) => s.slug),
            ),
          ),
        )
      const bySlug = new Map(found.map((s) => [s.slug, s]))
      const codes = await tx
        .select()
        .from(locationPrecincts)
        .where(
          inArray(
            locationPrecincts.locationId,
            found.map((r) => r.id),
          ),
        )
      const saved = new Map<string, string[]>()
      for (const code of codes) {
        const list = saved.get(code.locationId) ?? []
        list.push(code.precinct)
        saved.set(code.locationId, list)
      }
      const insertCodes = []
      for (const site of sites) {
        const row = bySlug.get(site.slug)
        if (!row) throw new SetupError('The location list changed. Please preview again.')
        locationIds.set(`${kind}:${site.slug}`, row.id)
        if (fresh.has(row.id)) {
          for (const precinct of site.precincts) insertCodes.push({ locationId: row.id, precinct })
        } else if (
          ['name', 'city', 'street', 'state', 'postalCode'].some((k) => {
            const key = k as 'name' | 'city' | 'street' | 'state' | 'postalCode'
            return row[key] !== site[key]
          }) ||
          (saved.get(row.id) ?? []).sort().join(' ') !== [...site.precincts].sort().join(' ')
        ) {
          throw new SetupError(
            `Site ${site.slug} already has different details or precincts. Use the existing details or choose a different slug.`,
          )
        }
      }
      for (let n = 0; n < insertCodes.length; n += 500)
        await tx.insert(locationPrecincts).values(insertCodes.slice(n, n + 500))
    }
    const ids: string[] = []
    for (const { values, slots } of plan.cycles) {
      const [created] = await tx
        .insert(elections)
        .values(values)
        .onConflictDoNothing({ target: elections.slug })
        .returning({ id: elections.id })
      if (!created && mode === 'new')
        throw new SetupError(
          'This election URL already exists. No changes were made. Choose another slug for a new election.',
        )
      const election =
        created ??
        (
          await tx
            .select({ id: elections.id })
            .from(elections)
            .where(eq(elections.slug, values.slug))
            .for('update')
        )[0]
      if (!election) throw new SetupError('The election changed. Please preview again.')
      const electionId = election.id
      ids.push(electionId)
      const rows = slots.flatMap(({ kind, ...window }) =>
        plan.sites[kind].map((s) => ({
          ...window,
          electionId,
          locationId: locationIds.get(`${kind}:${s.slug}`)!,
        })),
      )
      if (!created) {
        const current = await tx.select().from(shifts).where(eq(shifts.electionId, electionId))
        const signature = (r: (typeof rows)[number]) =>
          `${r.locationId}/${r.shiftDate}/${r.startsAt.toISOString()}/${r.endsAt.toISOString()}`
        const expected = new Set(rows.map(signature))
        if (current.length !== rows.length || current.some((r) => !expected.has(signature(r)))) {
          throw new SetupError(
            'Existing schedule differs. Use a new election slug instead of moving or duplicating booked shifts.',
          )
        }
        // Keep owner-edited wording intact on re-import.
        await tx
          .update(elections)
          .set({ ...values, signupsClosedNote: undefined })
          .where(eq(elections.id, electionId))
      } else {
        for (let n = 0; n < rows.length; n += 250)
          await tx.insert(shifts).values(rows.slice(n, n + 250))
      }
    }
    return ids
  })
}
