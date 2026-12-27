'use client'

import Link from 'next/link'
import { useMemo, useState } from 'react'

import { CoverageBadge, EmptyState, INPUT_CLASS } from '@/components/ui'
import type { LocationSummary } from '@/lib/queries/locations'

type Props = {
  locations: LocationSummary[]
  basePath: string
  /** Display a filter for large lists of locations. */
  searchable?: boolean
  /**
   * New sign-ups are closed. Coverage numbers stay, but "N open" would invite
   * a claim the server will refuse.
   */
  signupsClosed?: boolean
}

export function LocationList({
  locations,
  basePath,
  searchable = false,
  signupsClosed = false,
}: Props) {
  const [query, setQuery] = useState('')
  const [city, setCity] = useState('')
  const [onlyOpen, setOnlyOpen] = useState(false)

  const cities = useMemo(
    () => [...new Set(locations.map((location) => location.city))].sort((a, b) => a.localeCompare(b)),
    [locations],
  )

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return locations.filter((location) => {
      if (city && location.city !== city) return false
      if (!signupsClosed && onlyOpen && location.filledSlots >= location.totalSlots) return false
      if (!q) return true
      return (
        location.name.toLowerCase().includes(q) ||
        location.city.toLowerCase().includes(q) ||
        location.street.toLowerCase().includes(q) ||
        location.precincts.some((p) => p.toLowerCase().includes(q))
      )
    })
  }, [locations, query, onlyOpen, city, signupsClosed])

  const byCity = useMemo(() => {
    const groups = new Map<string, LocationSummary[]>()
    for (const location of filtered) {
      const list = groups.get(location.city) ?? []
      list.push(location)
      groups.set(location.city, list)
    }
    return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b))
  }, [filtered])

  return (
    <div>
      {searchable && (
        <div className="mb-6 flex flex-col gap-4">
          {cities.length > 1 && (
            <div>
              <label htmlFor="location-city" className="mb-1.5 block text-base font-medium">
                City
              </label>
              <select
                id="location-city"
                value={city}
                onChange={(event) => setCity(event.target.value)}
                className={INPUT_CLASS}
              >
                <option value="">All cities</option>
                {cities.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label htmlFor="location-search" className="mb-1.5 block text-base font-medium">
              Find a location
            </label>
            <input
              id="location-search"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Name, street, or precinct number"
              className={INPUT_CLASS}
            />
          </div>
          {!signupsClosed && (
            <label className="flex min-h-12 items-center gap-3 text-base text-muted">
              <input
                type="checkbox"
                checked={onlyOpen}
                onChange={(event) => setOnlyOpen(event.target.checked)}
                className="size-6 shrink-0 accent-[var(--accent)]"
              />
              Only show locations with openings
            </label>
          )}
        </div>
      )}

      {searchable && (
        <p aria-live="polite" className="mb-4 text-sm text-subtle">
          {filtered.length} of {locations.length} locations
        </p>
      )}

      {filtered.length === 0 ? (
        <EmptyState title="No locations match that search">
          Try a city name like <strong>Sample City</strong>, or a precinct number like{' '}
          <strong>101</strong>.
        </EmptyState>
      ) : (
        <div className="space-y-8">
          {byCity.map(([city, items]) => (
            <section key={city}>
              <h2 className="mb-3 text-sm font-semibold uppercase tracking-widest text-subtle">
                {city}
              </h2>
              <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line">
                {items.map((location) => {
                  const open = location.totalSlots - location.filledSlots
                  return (
                    <li key={location.id}>
                      <Link
                        href={`${basePath}/${location.slug}`}
                        className="flex min-h-14 flex-col gap-3 bg-surface px-4 py-4 transition-colors hover:bg-surface-muted sm:flex-row sm:items-start sm:justify-between sm:px-5"
                      >
                        <div className="min-w-0">
                          <p className="font-medium">{location.name}</p>
                          <p className="mt-0.5 truncate text-sm text-muted">
                            {location.street}
                            {location.postalCode ? `, ${location.city} ${location.postalCode}` : ''}
                          </p>
                          {location.precincts.length > 0 && (
                            <p className="mt-1.5 text-sm text-subtle">
                              {location.precincts.length === 1 ? 'Precinct' : 'Precincts'}{' '}
                              {location.precincts.join(', ')}
                            </p>
                          )}
                        </div>
                        <div className="flex shrink-0 flex-row items-center justify-between gap-3 sm:flex-col sm:items-end">
                          <CoverageBadge
                            filled={location.filledSlots}
                            total={location.totalSlots}
                          />
                          <span className="text-base text-subtle">
                            {signupsClosed ? 'Closed' : open > 0 ? `${open} open` : 'All covered'}
                          </span>
                        </div>
                      </Link>
                    </li>
                  )
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  )
}
