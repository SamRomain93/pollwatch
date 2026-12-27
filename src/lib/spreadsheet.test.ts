import ExcelJS from 'exceljs'
import { describe, expect, it } from 'vitest'

import { type ExportColumn, exportFormat, exportResponse, toXlsx } from '@/lib/spreadsheet'
import { calendarDate, easternToUtc, easternWallClock } from '@/lib/time'
import { toCsv } from '@/lib/csv'

it.each(['  =SUM(1)', '\u200b＠name', '\ufeff+1', '\u0001-1', '\tText', '\nText', '　＋1', '﹦1'])('guards headers and data even after importer normalization: %j', value => {
  const expected = value.includes('\n') ? `"'${value}"` : `'${value}`
  expect(toCsv([value], [[value]])).toBe(`\ufeff${expected}\r\n${expected}\r\n`)
})

type Row = { name: string; birthdate: string; startsAt: Date; zip: string; shifts: number }

const columns: ExportColumn<Row>[] = [
  { header: 'Name', csv: (r) => r.name },
  {
    header: 'Date of Birth',
    csv: (r) => r.birthdate,
    xlsx: (r) => calendarDate(r.birthdate),
    numFmt: 'mm/dd/yyyy',
    width: 14,
  },
  {
    header: 'Start',
    csv: (r) => r.startsAt.toISOString(),
    xlsx: (r) => easternWallClock(r.startsAt),
    numFmt: 'h:mm AM/PM',
  },
  { header: 'Postal Code', csv: (r) => r.zip },
  { header: 'Shifts', csv: (r) => r.shifts },
]

const rows: Row[] = [
  {
    name: '=HYPERLINK("x")',
    birthdate: '1950-02-03',
    // Election Day is after DST ends: 7:00 AM EST.
    startsAt: easternToUtc(2026, 11, 3, 7),
    zip: '03301',
    shifts: 2,
  },
]

async function load(bytes: Uint8Array) {
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(bytes as unknown as ArrayBuffer)
  return workbook.worksheets[0]
}

describe('exportFormat', () => {
  it('defaults to xlsx and honours ?format=csv', () => {
    expect(exportFormat(new Request('https://x/admin/export/volunteers'))).toBe('xlsx')
    expect(exportFormat(new Request('https://x/admin/export/volunteers?format=CSV'))).toBe('csv')
    expect(exportFormat(new Request('https://x/admin/export/volunteers?format=bogus'))).toBe('xlsx')
  })
})

describe('toXlsx', () => {
  it('writes headers, a frozen header row, typed cells and widths', async () => {
    const sheet = await load(await toXlsx('Test', columns, rows))

    expect(sheet.name).toBe('Test')
    expect(sheet.getRow(1).values).toEqual([
      undefined,
      'Name',
      'Date of Birth',
      'Start',
      'Postal Code',
      'Shifts',
    ])
    expect(sheet.getRow(1).font?.bold).toBe(true)
    expect(sheet.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 })

    const row = sheet.getRow(2)
    // Stored as a literal string, not a formula.
    expect(row.getCell(1).value).toBe('=HYPERLINK("x")')
    expect(row.getCell(2).value).toEqual(new Date(Date.UTC(1950, 1, 3)))
    expect(row.getCell(2).numFmt).toBe('mm/dd/yyyy')
    const start = row.getCell(3).value as Date
    expect(start.getUTCHours()).toBe(7)
    expect(row.getCell(3).numFmt).toBe('h:mm AM/PM')
    expect(row.getCell(4).value).toBe('03301')
    expect(row.getCell(5).value).toBe(2)

    expect(sheet.getColumn(2).width).toBe(14)
    expect(sheet.getColumn(1).width).toBeGreaterThanOrEqual('=HYPERLINK("x")'.length)
  })
})

describe('exportResponse', () => {
  const options = { filenameBase: 'test', sheetName: 'Test', columns, rows }

  it('serves an xlsx attachment by default', async () => {
    const res = await exportResponse(new Request('https://x/e'), options)
    expect(res.headers.get('content-type')).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    )
    expect(res.headers.get('content-disposition')).toMatch(/filename="test-\d{4}-\d{2}-\d{2}\.xlsx"/)
    const bytes = new Uint8Array(await res.arrayBuffer())
    expect(String.fromCharCode(bytes[0], bytes[1])).toBe('PK')
  })

  it('still serves CSV with ?format=csv', async () => {
    const res = await exportResponse(new Request('https://x/e?format=csv'), options)
    expect(res.headers.get('content-type')).toBe('text/csv; charset=utf-8')
    expect(res.headers.get('content-disposition')).toMatch(/\.csv"/)
    const text = await res.text()
    expect(text).toContain('Name,Date of Birth,Start,Postal Code,Shifts')
    expect(text).toContain(`"'=HYPERLINK(""x"")",1950-02-03`)
  })
})
