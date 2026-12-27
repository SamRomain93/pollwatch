/**
 * RFC 4180 CSV. Written by hand rather than pulled in as a dependency because
 * the only hard part is quoting, and Excel's quirks are worth being explicit about.
 */

function escapeCell(value: unknown): string {
  if (value === null || value === undefined) return ''
  const s = String(value)

  // Importers can ignore controls or normalize full-width operators. Inspect
  // the normalized prefix but preserve the original spelling in the export.
  const normalized = s.normalize('NFKC')
  const unsafe = /^[\s\p{Cc}\p{Cf}]*[=+\-@]/u.test(normalized) || /^[ \p{Cf}]*[\t\r\n]/u.test(normalized)
  const guarded = unsafe ? `'${s}` : s

  return /[",\n\r]/.test(guarded) ? `"${guarded.replace(/"/g, '""')}"` : guarded
}

export function toCsv(headers: string[], rows: unknown[][]): string {
  const lines = [headers.map(escapeCell).join(',')]
  for (const row of rows) {
    lines.push(row.map(escapeCell).join(','))
  }
  // BOM so Excel on Windows reads UTF-8 correctly; CRLF per the spec.
  return `﻿${lines.join('\r\n')}\r\n`
}

export function csvResponse(filename: string, body: string): Response {
  return new Response(body, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${filename}"`,
      'cache-control': 'no-store',
    },
  })
}
