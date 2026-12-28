import 'server-only'

import ExcelJS from 'exceljs'

import { csvResponse, toCsv } from '@/lib/csv'
import { easternDateKey } from '@/lib/time'

/**
 * Admin exports as Excel workbooks (the default) or CSV (`?format=csv`).
 *
 * Organizers transfer these rows to local designation forms. Reading them
 * from a workbook avoids surprises compared with a CSV that
 * Excel has to guess at: dates stay dates, phone numbers and ZIP codes stay
 * text, the header row stays put while scrolling.
 *
 * Each column is defined once and rendered twice — `csv` keeps the CSV output
 * byte-for-byte what it was before the workbook format was added.
 */

export type XlsxCell = string | number | Date | null | undefined

export interface ExportColumn<T> {
  header: string
  /** CSV value. */
  csv: (row: T) => unknown
  /** Workbook value; defaults to the CSV value. Return a Date for date/time cells. */
  xlsx?: (row: T) => XlsxCell
  /** Excel number format for this column, e.g. `mm/dd/yyyy`. */
  numFmt?: string
  /** Fixed width in characters; otherwise sized to the content. */
  width?: number
}

export type ExportFormat = 'xlsx' | 'csv'

export function exportFormat(request: Request): ExportFormat {
  const format = new URL(request.url).searchParams.get('format')
  return format?.toLowerCase() === 'csv' ? 'csv' : 'xlsx'
}

/** `pollwatcher-volunteers-2026-11-03.xlsx` */
export function datedExportFilename(base: string, format: ExportFormat): string {
  return `${base}-${easternDateKey(new Date())}.${format}`
}

const MIN_WIDTH = 8
const MAX_WIDTH = 50

function autoWidth<T>(column: ExportColumn<T>, rows: T[]): number {
  if (column.width) return column.width
  let longest = column.header.length
  for (const row of rows) {
    const value = column.csv(row)
    const length = value === null || value === undefined ? 0 : String(value).length
    if (length > longest) longest = length
  }
  return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, longest + 2))
}

export async function toXlsx<T>(
  sheetName: string,
  columns: ExportColumn<T>[],
  rows: T[],
): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'PollWatcher'
  workbook.created = new Date()

  const sheet = workbook.addWorksheet(sheetName, {
    views: [{ state: 'frozen', xSplit: 0, ySplit: 1 }],
  })

  sheet.columns = columns.map((column) => ({
    header: column.header,
    width: autoWidth(column, rows),
    style: column.numFmt ? { numFmt: column.numFmt } : {},
  }))

  for (const row of rows) {
    // Strings are written as literal text, never as formulas, so a value that
    // starts with "=" is inert here without the quote-prefix the CSV needs.
    sheet.addRow(
      columns.map((column) => {
        const value = column.xlsx ? column.xlsx(row) : column.csv(row)
        return value === undefined ? null : (value as XlsxCell)
      }),
    )
  }

  const header = sheet.getRow(1)
  header.font = { bold: true }
  header.alignment = { vertical: 'middle' }
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE7E6E6' } }
  header.eachCell((cell) => {
    cell.numFmt = 'General'
  })

  if (columns.length > 0) {
    sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } }
  }

  const buffer = await workbook.xlsx.writeBuffer()
  return new Uint8Array(buffer as ArrayBuffer)
}

export async function exportResponse<T>(
  request: Request,
  options: { filenameBase: string; sheetName: string; columns: ExportColumn<T>[]; rows: T[] },
): Promise<Response> {
  const { filenameBase, sheetName, columns, rows } = options
  const format = exportFormat(request)
  const filename = datedExportFilename(filenameBase, format)

  if (format === 'csv') {
    const csv = toCsv(
      columns.map((c) => c.header),
      rows.map((row) => columns.map((c) => c.csv(row))),
    )
    return csvResponse(filename, csv)
  }

  const body = await toXlsx(sheetName, columns, rows)
  return new Response(body as BodyInit, {
    headers: {
      'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'content-disposition': `attachment; filename="${filename}"`,
      'cache-control': 'no-store',
    },
  })
}
