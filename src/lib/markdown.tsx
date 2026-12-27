import type { ReactNode } from 'react'

import { isExternalHref, safeHref } from './safe-href'

/**
 * A deliberately small Markdown renderer.
 *
 * The Markdown on this site is written by the organizer — `src/content/
 * instructions.md` in the repo, plus whatever the owner has since edited through
 * `/admin/content`. That makes a full parser (and its dependency surface) more
 * risk than it removes. Supports headings, paragraphs, lists, blockquotes,
 * rules, and inline bold/italic/code/links.
 *
 * Link targets go through `safeHref`, because editable content is no longer
 * guaranteed to have passed a code review.
 *
 * Raw HTML in the source is escaped, not rendered.
 */

type Block =
  | { type: 'heading'; level: 2 | 3 | 4; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'list'; ordered: boolean; items: string[] }
  | { type: 'quote'; lines: string[] }
  | { type: 'table'; headers: string[]; rows: string[][] }
  | { type: 'rule' }

const TABLE_ROW = /^\s*\|(.+)\|\s*$/
/** `| --- | :--: |` — the separator that makes the line above a header row. */
const TABLE_DIVIDER = /^\s*\|(\s*:?-{2,}:?\s*\|)+\s*$/

function splitTableRow(line: string): string[] {
  return TABLE_ROW.exec(line)![1]
    .split('|')
    .map((cell) => cell.trim())
}

function parseBlocks(markdown: string): Block[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  const blocks: Block[] = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]

    if (line.trim() === '') {
      i++
      continue
    }

    if (/^---+\s*$/.test(line)) {
      blocks.push({ type: 'rule' })
      i++
      continue
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    if (heading) {
      // The page supplies its own <h1>, so document headings start at <h2>.
      const level = Math.min(Math.max(heading[1].length, 2), 4) as 2 | 3 | 4
      blocks.push({ type: 'heading', level, text: heading[2].trim() })
      i++
      continue
    }

    if (/^>\s?/.test(line)) {
      const quoted: string[] = []
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        quoted.push(lines[i].replace(/^>\s?/, ''))
        i++
      }
      blocks.push({ type: 'quote', lines: quoted.filter((l) => l.trim() !== '') })
      continue
    }

    if (TABLE_ROW.test(line) && i + 1 < lines.length && TABLE_DIVIDER.test(lines[i + 1])) {
      const headers = splitTableRow(line)
      i += 2 // consume the header and its divider
      const rows: string[][] = []
      while (i < lines.length && TABLE_ROW.test(lines[i])) {
        rows.push(splitTableRow(lines[i]))
        i++
      }
      blocks.push({ type: 'table', headers, rows })
      continue
    }

    const bullet = /^\s*[-*+]\s+/
    const numbered = /^\s*\d+[.)]\s+/
    if (bullet.test(line) || numbered.test(line)) {
      const ordered = numbered.test(line)
      const marker = ordered ? numbered : bullet
      const items: string[] = []
      while (i < lines.length && marker.test(lines[i])) {
        items.push(lines[i].replace(marker, '').trim())
        i++
        // Continuation lines belong to the item above.
        while (i < lines.length && lines[i].trim() !== '' && !marker.test(lines[i]) && !/^#{1,6}\s/.test(lines[i])) {
          items[items.length - 1] += ` ${lines[i].trim()}`
          i++
        }
      }
      blocks.push({ type: 'list', ordered, items })
      continue
    }

    const paragraph: string[] = []
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^#{1,6}\s/.test(lines[i]) &&
      !/^>\s?/.test(lines[i]) &&
      !bullet.test(lines[i]) &&
      !numbered.test(lines[i]) &&
      !TABLE_ROW.test(lines[i]) &&
      !/^---+\s*$/.test(lines[i])
    ) {
      paragraph.push(lines[i].trim())
      i++
    }
    blocks.push({ type: 'paragraph', text: paragraph.join(' ') })
  }

  return blocks
}

/** Inline: `code`, **bold**, *italic*, [text](href). */
function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const pattern = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*]+\*)|(\[[^\]]+\]\([^)]+\))/g
  const nodes: ReactNode[] = []
  let lastIndex = 0
  let match: RegExpExecArray | null
  let key = 0

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) nodes.push(text.slice(lastIndex, match.index))
    const token = match[0]
    const k = `${keyPrefix}-${key++}`

    if (token.startsWith('`')) {
      nodes.push(
        <code key={k} className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[0.9em]">
          {token.slice(1, -1)}
        </code>,
      )
    } else if (token.startsWith('**')) {
      nodes.push(<strong key={k}>{token.slice(2, -2)}</strong>)
    } else if (token.startsWith('*')) {
      nodes.push(<em key={k}>{token.slice(1, -1)}</em>)
    } else {
      const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token)!
      const href = safeHref(link[2])
      if (href === null) {
        // Not a scheme we will render. Show the label as plain text rather than
        // dropping it — the sentence still reads, and nothing executes.
        nodes.push(<span key={k}>{link[1]}</span>)
      } else {
        nodes.push(
          <a
            key={k}
            href={href}
            {...(isExternalHref(href) ? { target: '_blank', rel: 'noreferrer' } : {})}
            className="text-accent underline underline-offset-4"
          >
            {link[1]}
          </a>,
        )
      }
    }
    lastIndex = pattern.lastIndex
  }

  if (lastIndex < text.length) nodes.push(text.slice(lastIndex))
  return nodes
}

export function Markdown({ source }: { source: string }) {
  const blocks = parseBlocks(source)

  return (
    <div className="space-y-5 text-base leading-relaxed">
      {blocks.map((block, index) => {
        const key = `b${index}`
        switch (block.type) {
          case 'heading': {
            const classes = {
              2: 'mt-10 text-2xl font-semibold tracking-tight first:mt-0',
              3: 'mt-8 text-lg font-semibold tracking-tight',
              4: 'mt-6 text-base font-semibold',
            } as const
            const Tag = `h${block.level}` as 'h2' | 'h3' | 'h4'
            return (
              <Tag key={key} className={classes[block.level]}>
                {renderInline(block.text, key)}
              </Tag>
            )
          }
          case 'paragraph':
            return (
              <p key={key} className="text-muted">
                {renderInline(block.text, key)}
              </p>
            )
          case 'list': {
            const Tag = block.ordered ? 'ol' : 'ul'
            return (
              <Tag
                key={key}
                className={`ml-5 space-y-2 text-muted ${
                  block.ordered ? 'list-decimal' : 'list-disc'
                }`}
              >
                {block.items.map((item, itemIndex) => (
                  <li key={`${key}-${itemIndex}`} className="pl-1">
                    {renderInline(item, `${key}-${itemIndex}`)}
                  </li>
                ))}
              </Tag>
            )
          }
          case 'quote':
            return (
              <blockquote
                key={key}
                className="border-l-4 border-partial bg-partial-soft px-4 py-3 text-sm"
              >
                {block.lines.map((line, lineIndex) => (
                  <p key={`${key}-${lineIndex}`} className={lineIndex > 0 ? 'mt-2' : undefined}>
                    {renderInline(line, `${key}-${lineIndex}`)}
                  </p>
                ))}
              </blockquote>
            )
          case 'table':
            return (
              <div key={key}>
                <div className="space-y-3 lg:hidden">
                  {block.rows.map((row, rowIndex) => (
                    <div
                      key={`${key}-card${rowIndex}`}
                      className="rounded-lg border border-line bg-surface px-4 py-2"
                    >
                      {block.headers.map((header, headerIndex) => (
                        <div
                          key={`${key}-card${rowIndex}c${headerIndex}`}
                          className="border-b border-line py-3 last:border-b-0"
                        >
                          <p className="text-sm font-semibold text-subtle">
                            {renderInline(header, `${key}-ch${rowIndex}-${headerIndex}`)}
                          </p>
                          <p className="mt-1 text-base">
                            {renderInline(
                              row[headerIndex] ?? '',
                              `${key}-cc${rowIndex}-${headerIndex}`,
                            )}
                          </p>
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
                <div className="hidden overflow-x-auto rounded-lg border border-line lg:block">
                <table className="w-full border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-line bg-surface-muted text-left">
                      {block.headers.map((header, headerIndex) => (
                        <th
                          key={`${key}-h${headerIndex}`}
                          scope="col"
                          className="px-4 py-3 text-xs font-semibold uppercase tracking-wider text-subtle"
                        >
                          {renderInline(header, `${key}-h${headerIndex}`)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {block.rows.map((row, rowIndex) => (
                      <tr key={`${key}-r${rowIndex}`}>
                        {row.map((cell, cellIndex) => (
                          <td key={`${key}-r${rowIndex}c${cellIndex}`} className="px-4 py-3">
                            {renderInline(cell, `${key}-r${rowIndex}c${cellIndex}`)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
                </div>
              </div>
            )
          case 'rule':
            return <hr key={key} className="border-line" />
        }
      })}
    </div>
  )
}
