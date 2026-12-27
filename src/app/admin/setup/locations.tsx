'use client'

import { createContext, useContext, useState, type ReactNode } from 'react'
import { Alert, Button, INPUT_CLASS } from '@/components/ui'
import { csvRow, readSites, siteLimit, template } from '@/lib/setup/sites'

const columns = ['Name', 'Street', 'City', 'State', 'ZIP', 'Precincts', 'Slug']
const LocationState = createContext('')

export function LocationStateProvider({ state, children }: { state: string; children: ReactNode }) {
  return <LocationState.Provider value={state}>{children}</LocationState.Provider>
}

export function useLocationState() { return useContext(LocationState) }

export function Locations({ prefix }: { prefix: 'day' | 'early' }) {
  const state = useContext(LocationState)
  const [source, setSource] = useState('')
  const [reading, setReading] = useState(false)
  const [error, setError] = useState('')
  const [manual, setManual] = useState(false)
  const label = prefix === 'day' ? 'Election Day' : 'Early voting'
  const kind = prefix === 'day' ? 'election_day' : 'early_voting'
  const blank = () => ['', '', '', state, '', '', '']
  const [row, setRow] = useState(blank)
  const standard = !source.trim() || source.trimStart().split(/\r?\n/)[0] === template.trim()
  function append() {
    const next = (source.trim() || template.trim()) + '\n' + csvRow(row)
    try {
      if (!/^[a-z]{2}$/i.test(row[3].trim())) throw new Error('Enter the location’s two-letter state or region.')
      readSites(next, kind, state)
      setSource(next)
      setRow(blank())
      setManual(false)
      setError('')
    } catch (e) {
      setError((e as Error).message)
    }
  }
  async function load(file: File) {
    setReading(true)
    setError('')
    try {
      if (file.size > siteLimit)
        throw new Error('Use a CSV up to 180 KB. Larger imports can use the file importer.')
      const text = await file.text()
      if (text.includes('\uFFFD')) throw new Error('Save the file as CSV UTF-8 first.')
      setSource(text)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setReading(false)
    }
  }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">Locations</h3>
        <a
          download={`${prefix}-locations.csv`}
          className="text-accent underline underline-offset-4"
          href={`data:text/csv;charset=utf-8,${encodeURIComponent(template)}`}
        >
          Download CSV template
        </a>
      </div>
      <p className="text-sm text-muted">
        Add locations one at a time, upload a CSV or paste spreadsheet rows with headings. Name,
        street and city are required. {state ? `Blank states use ${state}. Enter another two-letter code to override it.` : 'Include a two-letter state on each row.'} Keep ZIPs and precincts as text.{' '}
        {prefix === 'day' ? 'Separate precincts with spaces.' : 'Leave precincts blank.'} No
        volunteer data.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="secondary"
          disabled={!standard || manual || reading}
          onClick={() => {
            setManual(true)
            setError('')
          }}
        >
          Add a location
        </Button>
        <input
          type="file"
          accept=".csv,.tsv,text/csv"
          className="w-full min-w-0 max-w-sm text-sm file:mr-2 file:min-h-11 file:rounded-md file:border file:border-line file:bg-surface file:px-3 file:font-medium"
          aria-label={`${label} location file`}
          disabled={reading || manual || Boolean(source.trim())}
          onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (f) void load(f)
          }}
        />
        {source && !manual && (
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setSource('')
              setError('')
            }}
          >
            Clear sheet
          </Button>
        )}
      </div>
      {!standard && (
        <p className="text-sm text-subtle">
          Custom columns: edit the sheet below, or use the template to add sites manually.
        </p>
      )}
      {manual && (
        <div className="space-y-4 rounded-lg border border-line bg-surface-muted p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            {columns.map((column, i) =>
              i === 5 && prefix === 'early' ? null : (
                <label key={column} className="text-sm font-medium">
                  {column}
                  {i > 3 ? ' (optional)' : ''}
                  <input
                    className={INPUT_CLASS}
                    value={row[i]}
                    maxLength={i === 3 ? 2 : 160}
                    autoCapitalize={i === 3 ? 'characters' : undefined}
                    onChange={(e) =>
                      setRow(row.map((value, j) => (i === j ? e.target.value : value)))
                    }
                  />
                </label>
              ),
            )}
          </div>
          <p className="text-sm text-muted">
            Leave the slug blank to use the site name in its link.
          </p>
          <Button type="button" onClick={append}>
            Add to sheet
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setManual(false)
              setRow(blank())
              setError('')
            }}
          >
            Cancel
          </Button>
        </div>
      )}
      {error && <Alert tone="error">{error}</Alert>}
      <label className="block text-sm font-medium">
        {label} sheet
        <textarea
          required
          rows={4}
          spellCheck={false}
          readOnly={reading || manual}
          maxLength={siteLimit}
          name={prefix + 'Csv'}
          value={source}
          placeholder={template.trim()}
          onChange={(e) => {
            setSource(e.target.value)
            setError('')
          }}
          className={`${INPUT_CLASS} mt-2 font-mono text-sm`}
        />
      </label>
      {(reading || manual) && <input type="hidden" name="busy" value="1" />}
    </div>
  )
}
