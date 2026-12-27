import 'server-only'

import { z } from 'zod'
import { csvResponse, toCsv } from '@/lib/csv'
import { datedExportFilename, toXlsx, type ExportFormat } from '@/lib/spreadsheet'
import { formatElectionTime } from '@/lib/time'
import type { Policy } from './model'

export const DESIGNATION_FIELDS = {
  firstName: 'First name', lastName: 'Last name', election: 'Election', shiftDate: 'Shift date',
  startsAt: 'Start (local)', endsAt: 'End (local)', slot: 'Assignment role',
  location: 'Polling place', locationCity: 'Polling place city', kind: 'Voting phase',
  birthdate: 'Date of birth', street: 'Street address', apartment: 'Apartment or unit',
  city: 'Home city', state: 'Home state', postalCode: 'Home ZIP code', precinct: 'Volunteer precinct',
} as const
export type DesignationField = keyof typeof DESIGNATION_FIELDS
export type DesignationRow = Partial<Record<DesignationField, string | Date | null>>
export type DesignationColumn = { field: DesignationField; label: string }
const safeDefaults = new Set<DesignationField>(['firstName', 'lastName', 'shiftDate', 'startsAt', 'endsAt', 'location', 'slot'])
const personal = ['birthdate', 'street', 'apartment', 'city', 'state', 'postalCode', 'precinct'] as const

export function availableDesignationFields(policy: Policy): DesignationField[] {
  return (Object.keys(DESIGNATION_FIELDS) as DesignationField[]).filter((field) =>
    !personal.some((key) => key === field && policy.fields[key] === 'hidden'),
  )
}
export const designationDefault = (field: DesignationField) => safeDefaults.has(field)

export function parseDesignation(form: FormData, policy: Policy) {
  const allowed = new Set<string>(availableDesignationFields(policy))
  const election = z.uuid().safeParse(form.get('electionId'))
  const format = z.enum(['csv', 'xlsx']).safeParse(form.get('format'))
  const selection = form.getAll('field')
  const includeBackups = form.get('includeBackups')
  if (!election.success || !format.success || (includeBackups !== null && includeBackups !== 'on')) return null
  if (!selection.length || selection.length > allowed.size || new Set(selection).size !== selection.length) return null
  const columns: Array<DesignationColumn & { order: number }> = []
  for (const selected of selection) {
    if (typeof selected !== 'string' || !allowed.has(selected)) return null
    const field = selected as DesignationField
    const label = form.get(`label.${field}`)
    const order = form.get(`order.${field}`)
    if (typeof label !== 'string' || !label.trim() || label.length > 80 || /[\u0000-\u001f\u007f]/.test(label)) return null
    if (typeof order !== 'string' || !/^(?:[1-9]|1[0-7])$/.test(order)) return null
    columns.push({ field, label: label.trim(), order: Number(order) })
  }
  if (new Set(columns.map((c) => c.order)).size !== columns.length || new Set(columns.map((c) => c.label.toLowerCase())).size !== columns.length) return null
  return { electionId: election.data, format: format.data, includeBackups: includeBackups === 'on', columns: columns.sort((a, b) => a.order - b.order) }
}

function cell(field: DesignationField, value: string | Date | null | undefined): string {
  if (value == null) return ''
  if (value instanceof Date) return formatElectionTime(value)
  if (field === 'kind') return value === 'early_voting' ? 'Early voting' : 'Election day'
  if (field === 'slot') return value === 'backup' ? 'Backup' : 'Primary'
  return value
}

export async function designationFile(format: ExportFormat, columns: DesignationColumn[], rows: DesignationRow[]) {
  const filename = datedExportFilename('pollwatcher-designation', format)
  if (format === 'csv') return csvResponse(filename, toCsv(columns.map((c) => c.label),
    rows.map((row) => columns.map((c) => cell(c.field, row[c.field])))))
  // ExcelJS writes primitive strings including user-provided labels as text.
  const bytes = await toXlsx('Designation', columns.map(({ field, label }) => ({ header: label, csv: (row: DesignationRow) => cell(field, row[field]) })), rows)
  return new Response(bytes as BodyInit, { headers: {
    'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'content-disposition': `attachment; filename="${filename}"`, 'cache-control': 'no-store',
  } })
}
