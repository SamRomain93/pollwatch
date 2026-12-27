'use client'

import { useMemo, useState, useTransition } from 'react'

import {
  invitePerson,
  resendPersonInvite,
  setPersonActive,
  setPersonRole,
  setPersonScope,
} from '@/app/admin/actions'
import { Alert, Button, Card, INPUT_CLASS } from '@/components/ui'
import { ROLE_DESCRIPTION, ROLE_LABEL, type Role } from '@/lib/auth/capabilities'

type Person = {
  id: string
  username: string
  email: string | null
  role: Role
  isActive: boolean
  lastLoginAt: Date | null
  hasPassword: boolean
  cities: string[]
  precincts: string[]
  locationIds: string[]
  manageable: boolean
}

type LocationOption = { id: string; name: string; city: string; kind: string }

/**
 * The People screen.
 *
 * Everything here is presentation. Hiding a control for an account the actor
 * cannot manage is a courtesy — every action re-checks the capability and the
 * rank server-side, and the rank check runs in the SQL WHERE clause, so a
 * hand-made request simply matches no rows.
 */
export function PeopleManager({
  people,
  cities,
  locations,
  assignableRoles,
  actorUserId,
}: {
  people: Person[]
  cities: string[]
  locations: LocationOption[]
  assignableRoles: Role[]
  actorUserId: string
}) {
  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(null)
  const [pending, startTransition] = useTransition()
  const [expanded, setExpanded] = useState<string | null>(null)

  const run = (fn: () => Promise<{ ok: boolean; message?: string }>) => {
    startTransition(async () => {
      const result = await fn()
      setNotice({
        tone: result.ok ? 'success' : 'error',
        text: result.message ?? (result.ok ? 'Saved.' : 'That did not work.'),
      })
    })
  }

  return (
    <div className="space-y-8">
      {notice && (
        <Alert tone={notice.tone}>{notice.text}</Alert>
      )}

      <InviteForm roles={assignableRoles} onDone={run} pending={pending} />

      <div className="space-y-4">
        {people.map((person) => (
          <Card key={person.id} className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-semibold">
                  {person.username}
                  {person.id === actorUserId && (
                    <span className="ml-2 text-xs font-normal text-subtle">(you)</span>
                  )}
                </p>
                <p className="truncate text-sm text-muted">{person.email ?? 'No email on file'}</p>
                <p className="mt-1 text-xs text-subtle">
                  {ROLE_LABEL[person.role]} — {ROLE_DESCRIPTION[person.role]}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {!person.isActive && (
                  <span className="rounded-full bg-danger-soft px-2.5 py-1 text-xs font-medium text-danger">
                    Disabled
                  </span>
                )}
                {!person.hasPassword && (
                  <span className="rounded-full bg-surface-muted px-2.5 py-1 text-xs font-medium text-muted">
                    Invite not accepted
                  </span>
                )}
                {person.role === 'captain' &&
                  person.cities.length + person.precincts.length + person.locationIds.length === 0 && (
                    <span className="rounded-full bg-danger-soft px-2.5 py-1 text-xs font-medium text-danger">
                      No areas assigned — sees nothing
                    </span>
                  )}
              </div>
            </div>

            {person.role === 'captain' && (
              <p className="text-sm text-muted">
                {describeScope(person, locations)}
              </p>
            )}

            {person.manageable && (
              <div className="flex flex-wrap gap-2 border-t border-line pt-4">
                <select
                  aria-label={`Role for ${person.username}`}
                  className={`${INPUT_CLASS} w-full sm:w-auto sm:min-w-44`}
                  defaultValue={person.role}
                  disabled={pending}
                  onChange={(event) => {
                    const role = event.target.value as Role
                    if (role !== person.role) run(() => setPersonRole({ userId: person.id, role }))
                  }}
                >
                  {[...new Set([person.role, ...assignableRoles])].map((role) => (
                    <option key={role} value={role} disabled={!assignableRoles.includes(role)}>
                      {ROLE_LABEL[role]}
                    </option>
                  ))}
                </select>

                {person.role === 'captain' && (
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={pending}
                    onClick={() => setExpanded(expanded === person.id ? null : person.id)}
                  >
                    {expanded === person.id ? 'Close areas' : 'Assign areas'}
                  </Button>
                )}

                {person.email && !person.hasPassword && (
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={pending}
                    onClick={() => run(() => resendPersonInvite({ userId: person.id }))}
                  >
                    Resend invite
                  </Button>
                )}

                <Button
                  type="button"
                  variant="secondary"
                  disabled={pending}
                  onClick={() =>
                    run(() => setPersonActive({ userId: person.id, isActive: !person.isActive }))
                  }
                >
                  {person.isActive ? 'Disable' : 'Re-enable'}
                </Button>
              </div>
            )}

            {expanded === person.id && person.manageable && (
              <ScopeEditor
                person={person}
                cities={cities}
                locations={locations}
                pending={pending}
                onSave={(grant) => run(() => setPersonScope({ userId: person.id, ...grant }))}
              />
            )}
          </Card>
        ))}
      </div>
    </div>
  )
}

function describeScope(person: Person, locations: LocationOption[]): string {
  const parts: string[] = []
  if (person.cities.length) parts.push(`Cities: ${person.cities.join(', ')}`)
  if (person.locationIds.length) {
    const names = person.locationIds
      .map((id) => locations.find((l) => l.id === id)?.name)
      .filter(Boolean)
    parts.push(`Locations: ${names.join(', ')}`)
  }
  if (person.precincts.length) parts.push(`Precincts: ${person.precincts.join(', ')}`)
  return parts.length ? parts.join(' · ') : 'No areas assigned yet.'
}

function InviteForm({
  roles,
  onDone,
  pending,
}: {
  roles: Role[]
  onDone: (fn: () => Promise<{ ok: boolean; message?: string }>) => void
  pending: boolean
}) {
  const [open, setOpen] = useState(false)
  const [username, setUsername] = useState('')
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<Role>(roles.includes('captain') ? 'captain' : roles[0])

  if (!open) {
    return (
      <Button type="button" onClick={() => setOpen(true)}>
        Invite someone
      </Button>
    )
  }

  return (
    <Card className="space-y-4">
      <h2 className="font-semibold">Invite someone</h2>
      <p className="text-sm text-muted">
        They get an email with a link to choose their own password. Nobody, including you, can see or
        set it for them.
      </p>

      <div className="grid gap-4 sm:grid-cols-3">
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Username</span>
          <input
            className={INPUT_CLASS}
            value={username}
            autoComplete="off"
            onChange={(e) => setUsername(e.target.value)}
          />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Email</span>
          <input
            className={INPUT_CLASS}
            type="email"
            inputMode="email"
            value={email}
            autoComplete="off"
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Role</span>
          <select
            className={INPUT_CLASS}
            value={role}
            onChange={(e) => setRole(e.target.value as Role)}
          >
            {roles.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
          </select>
        </label>
      </div>

      <p className="text-xs text-subtle">{ROLE_DESCRIPTION[role]}</p>

      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          disabled={pending || !username || !email}
          onClick={() =>
            onDone(async () => {
              const result = await invitePerson({ username, email, role })
              if (result.ok) {
                setUsername('')
                setEmail('')
                setOpen(false)
              }
              return result
            })
          }
        >
          Send invite
        </Button>
        <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </Card>
  )
}

/**
 * Cities, individual polling places, and precinct numbers.
 *
 * A captain’s scope is the union of city, location and precinct grants.
 */
function ScopeEditor({
  person,
  cities,
  locations,
  pending,
  onSave,
}: {
  person: Person
  cities: string[]
  locations: LocationOption[]
  pending: boolean
  onSave: (grant: { cities: string[]; precincts: string[]; locationIds: string[] }) => void
}) {
  const [selectedCities, setCities] = useState<string[]>(person.cities)
  const [selectedLocations, setLocations] = useState<string[]>(person.locationIds)
  const [precincts, setPrecincts] = useState(person.precincts.join(', '))
  const [filter, setFilter] = useState('')

  const shown = useMemo(() => {
    const needle = filter.trim().toLowerCase()
    if (!needle) return locations
    return locations.filter(
      (l) => l.name.toLowerCase().includes(needle) || l.city.toLowerCase().includes(needle),
    )
  }, [filter, locations])

  const toggle = (list: string[], value: string, set: (v: string[]) => void) =>
    set(list.includes(value) ? list.filter((v) => v !== value) : [...list, value])

  return (
    <div className="space-y-5 border-t border-line pt-4">
      <div>
        <p className="mb-2 text-sm font-medium">Whole cities</p>
        <div className="flex flex-wrap gap-2">
          {cities.map((city) => {
            const on = selectedCities.includes(city)
            return (
              <button
                key={city}
                type="button"
                onClick={() => toggle(selectedCities, city, setCities)}
                className={`min-h-11 rounded-md border px-3 py-2 text-sm transition-colors ${
                  on
                    ? 'border-accent bg-accent-soft font-medium text-foreground'
                    : 'border-line text-muted hover:border-accent/50'
                }`}
              >
                {city}
              </button>
            )
          })}
        </div>
      </div>

      <div>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-medium">
            Individual polling places
            <span className="ml-2 font-normal text-subtle">{selectedLocations.length} selected</span>
          </p>
          <input
            className={`${INPUT_CLASS} w-full sm:w-auto sm:min-w-48`}
            placeholder="Filter by name or city"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </div>
        <div className="max-h-64 space-y-1 overflow-y-auto rounded-md border border-line p-2">
          {shown.map((location) => {
            const on = selectedLocations.includes(location.id)
            return (
              <label
                key={location.id}
                className="flex min-h-11 cursor-pointer items-center gap-3 rounded px-2 py-1.5 text-sm hover:bg-surface-muted"
              >
                <input
                  type="checkbox"
                  className="size-6 shrink-0 accent-[var(--accent)]"
                  checked={on}
                  onChange={() => toggle(selectedLocations, location.id, setLocations)}
                />
                <span className="min-w-0 flex-1 truncate">
                  {location.name}
                  <span className="text-subtle"> · {location.city}</span>
                </span>
                <span className="shrink-0 text-xs text-subtle">
                  {location.kind === 'early_voting' ? 'Early voting' : 'Election Day'}
                </span>
              </label>
            )
          })}
          {shown.length === 0 && <p className="p-2 text-sm text-subtle">No matches.</p>}
        </div>
      </div>

      <label className="block text-sm">
        <span className="mb-1 block font-medium">Precinct numbers</span>
        <input
          className={INPUT_CLASS}
          value={precincts}
          placeholder="e.g. 001, 002, 003"
          onChange={(e) => setPrecincts(e.target.value)}
        />
        <span className="mt-1 block text-xs text-subtle">
          Separate with commas. Covers every location hosting that precinct.
        </span>
      </label>

      {selectedCities.length === 0 &&
        selectedLocations.length === 0 &&
        precincts
          .split(',')
          .map((p) => p.trim())
          .filter(Boolean).length === 0 && (
          <p className="text-sm text-subtle">
            Nothing selected yet — this captain will see nothing until at least one city, location
            or precinct is saved. That is the safe default, not a bug.
          </p>
        )}

      {/* A bare-sites grant looks complete on this form but reads silently in two
          places: the digest's new-volunteer arm has no location leg (volunteers
          are tied to cities and precincts, not buildings), and the roster's only
          location leg is "holds a shift here". Say so while the grant is being
          made, when a city or precinct can still be added in one tap. */}
      {selectedCities.length === 0 &&
        precincts
          .split(',')
          .map((p) => p.trim())
          .filter(Boolean).length === 0 &&
        selectedLocations.length > 0 && (
          <p className="text-sm text-subtle">
            Individual sites only: this captain will see claims and coverage for these buildings,
            but not new-volunteer notices — volunteers register with a city and precinct, not a
            building. Add their city or a precinct above if they should get those too.
          </p>
        )}

      <Button
        type="button"
        disabled={pending}
        onClick={() =>
          onSave({
            cities: selectedCities,
            locationIds: selectedLocations,
            precincts: precincts
              .split(',')
              .map((p) => p.trim())
              .filter(Boolean),
          })
        }
      >
        Save areas for {person.username}
      </Button>
    </div>
  )
}
