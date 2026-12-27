import 'server-only'

import { isUuid, json } from './http'
import { bearerKey, digestKey } from './keys'
import type { Scope } from './scopes'
import { findScopes, readElections, readSites, readCoverage } from './store'

type Resource = 'elections' | 'sites' | 'coverage'
const unauthorized = () => json({ error: 'unauthorized' }, 401, { 'WWW-Authenticate': 'Bearer realm="pollwatcher"' })
const badRequest = () => json({ error: 'invalid_parameters' }, 400)

function page<T extends { id: string }>(rows: T[], limit: number) {
  const data = rows.slice(0, limit)
  return json({ data, nextCursor: rows.length > limit ? data[limit - 1].id : null })
}

export async function read(resource: Resource, request: Request) {
  const key = bearerKey(request)
  if (!key) return unauthorized()
  try {
    const scopes = await findScopes(digestKey(key))
    if (!scopes) return unauthorized()
    if (!scopes.includes(`${resource}:read` satisfies Scope)) return json({ error: 'insufficient_scope' }, 403)

    const params = new URL(request.url).searchParams
    const allowed = resource === 'elections' ? ['limit', 'after'] : resource === 'sites'
      ? ['election', 'limit', 'after'] : ['election']
    for (const name of params.keys()) {
      if (!allowed.includes(name) || params.getAll(name).length !== 1) return badRequest()
    }
    const election = params.get('election')
    if (resource !== 'elections' && (!election || !/^[a-z0-9][a-z0-9-]{0,95}$/.test(election))) return badRequest()
    const after = params.get('after')
    const limitParam = params.get('limit') ?? '50'
    if ((after !== null && !isUuid(after)) || !/^(?:[1-9][0-9]?|100)$/.test(limitParam)) return badRequest()
    const limit = Number(limitParam)

    if (resource === 'elections') {
      const rows = await readElections(after, limit + 1)
      return page(rows.map(({ id, slug, name, kind, electionDate, earlyVotingStart, earlyVotingEnd, shiftSignupsOpen }) =>
        ({ id, slug, name, kind, electionDate, earlyVotingStart, earlyVotingEnd, shiftSignupsOpen })), limit)
    }
    if (resource === 'sites') {
      const rows = await readSites(election!, after, limit + 1)
      return page(rows.map(({ id, slug, name, kind, street, city, state, postalCode }) =>
        ({ id, slug, name, kind, street, city, state, postalCode })), limit)
    }
    const row = await readCoverage(election!)
    if (!row) return json({ error: 'not_found' }, 404)
    const { shifts, primaryCapacity, primaryFilled, backupCapacity, backupFilled } = row
    return json({ data: { election: row.election, shifts, primaryCapacity, primaryFilled, backupCapacity, backupFilled } })
  } catch {
    return json({ error: 'unavailable' }, 503)
  }
}
