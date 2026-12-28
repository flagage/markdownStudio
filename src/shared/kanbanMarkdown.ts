export interface KanbanCard {
  checked: boolean
  text: string
  start: number
  end: number
}

export interface KanbanColumn {
  title: string
  line: number
  end: number
  cards: KanbanCard[]
}

export interface KanbanBoardModel {
  columns: KanbanColumn[]
}

export interface KanbanOps {
  parseKanban: (source: string) => KanbanBoardModel
  addCard: (source: string, columnIndex: number, text: string) => string
  updateCard: (source: string, columnIndex: number, cardIndex: number, text: string) => string
  setCardChecked: (source: string, columnIndex: number, cardIndex: number, checked: boolean) => string
  deleteCard: (source: string, columnIndex: number, cardIndex: number) => string
  moveCard: (source: string, fromColumn: number, fromIndex: number, toColumn: number, toIndex: number) => string
  addColumn: (source: string, title: string) => string
  renameColumn: (source: string, columnIndex: number, title: string) => string
  deleteColumn: (source: string, columnIndex: number) => string
}

export const markdownKanbanOps: KanbanOps = {
  parseKanban,
  addCard,
  updateCard,
  setCardChecked,
  deleteCard,
  moveCard,
  addColumn,
  renameColumn,
  deleteColumn
}

const COLUMN_PATTERN = /^## +(.*?)\s*$/
const CARD_PATTERN = /^- \[([ xX])\] ?(.*?)\s*$/
const CONTINUATION_PATTERN = /^( {2,}|\t)\S/

function eolOf(source: string): string {
  return source.includes('\r\n') ? '\r\n' : '\n'
}

function splitLines(source: string): string[] {
  return source.length === 0 ? [] : source.split(eolOf(source))
}

function joinLines(lines: string[], eol: string): string {
  return lines.join(eol)
}

function cleanText(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

function parseLines(lines: string[]): KanbanBoardModel {
  const columns: KanbanColumn[] = []
  let column: KanbanColumn | null = null
  let card: KanbanCard | null = null

  lines.forEach((line, index) => {
    const columnMatch = line.match(COLUMN_PATTERN)
    if (columnMatch) {
      column = { title: columnMatch[1], line: index, end: index + 1, cards: [] }
      columns.push(column)
      card = null
      return
    }
    if (!column) return
    const cardMatch = line.match(CARD_PATTERN)
    if (cardMatch) {
      card = {
        checked: cardMatch[1] !== ' ',
        text: cardMatch[2],
        start: index,
        end: index + 1
      }
      column.cards.push(card)
    } else if (card && CONTINUATION_PATTERN.test(line)) {
      card.end = index + 1
    } else {
      card = null
    }
    column.end = index + 1
  })

  return { columns }
}

export function parseKanban(source: string): KanbanBoardModel {
  return parseLines(splitLines(source))
}

function formatCard(text: string, checked: boolean): string {
  return `- [${checked ? 'x' : ' '}] ${cleanText(text)}`
}

function apply(source: string, edit: (lines: string[], model: KanbanBoardModel) => void): string {
  const lines = splitLines(source)
  edit(lines, parseLines(lines))
  return joinLines(lines, eolOf(source))
}

// Position right after the last card, or right after the heading for an empty column.
function cardsEnd(column: KanbanColumn): number {
  const last = column.cards[column.cards.length - 1]
  return last ? last.end : column.line + 1
}

export function addCard(source: string, columnIndex: number, text: string): string {
  if (!cleanText(text)) return source
  return apply(source, (lines, model) => {
    const column = model.columns[columnIndex]
    if (!column) return
    lines.splice(cardsEnd(column), 0, formatCard(text, false))
  })
}

export function updateCard(
  source: string,
  columnIndex: number,
  cardIndex: number,
  text: string
): string {
  if (!cleanText(text)) return source
  return apply(source, (lines, model) => {
    const card = model.columns[columnIndex]?.cards[cardIndex]
    if (!card) return
    lines[card.start] = formatCard(text, card.checked)
  })
}

export function setCardChecked(
  source: string,
  columnIndex: number,
  cardIndex: number,
  checked: boolean
): string {
  return apply(source, (lines, model) => {
    const card = model.columns[columnIndex]?.cards[cardIndex]
    if (!card) return
    lines[card.start] = formatCard(card.text, checked)
  })
}

export function deleteCard(source: string, columnIndex: number, cardIndex: number): string {
  return apply(source, (lines, model) => {
    const card = model.columns[columnIndex]?.cards[cardIndex]
    if (!card) return
    lines.splice(card.start, card.end - card.start)
  })
}

// `toIndex` is the position in the target column once the card has been removed.
export function moveCard(
  source: string,
  fromColumn: number,
  fromIndex: number,
  toColumn: number,
  toIndex: number
): string {
  return apply(source, (lines, model) => {
    const card = model.columns[fromColumn]?.cards[fromIndex]
    if (!card || !model.columns[toColumn]) return
    const moved = lines.splice(card.start, card.end - card.start)
    const after = parseLines(lines)
    const target = after.columns[toColumn]
    if (!target) return
    const index = Math.max(0, Math.min(toIndex, target.cards.length))
    const insertAt = index < target.cards.length ? target.cards[index].start : cardsEnd(target)
    lines.splice(insertAt, 0, ...moved)
  })
}

export function addColumn(source: string, title: string): string {
  const name = cleanText(title)
  if (!name) return source
  const eol = eolOf(source)
  const lines = splitLines(source)
  while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop()
  if (lines.length > 0) lines.push('')
  lines.push(`## ${name}`)
  return joinLines(lines, eol)
}

export function renameColumn(source: string, columnIndex: number, title: string): string {
  const name = cleanText(title)
  if (!name) return source
  return apply(source, (lines, model) => {
    const column = model.columns[columnIndex]
    if (column) lines[column.line] = `## ${name}`
  })
}

export function deleteColumn(source: string, columnIndex: number): string {
  return apply(source, (lines, model) => {
    const column = model.columns[columnIndex]
    if (!column) return
    const next = model.columns[columnIndex + 1]
    lines.splice(column.line, (next ? next.line : lines.length) - column.line)
  })
}

export const KANBAN_TEMPLATE = [
  '## À faire',
  '- [ ] Première tâche',
  '',
  '## En cours',
  '',
  '## Terminé'
].join('\n')

export interface KanbanBadge {
  kind: '@' | '#' | '!' | '~' | '^'
  value: string
}

// Metadata stays in the Markdown text; this only extracts it for display.
export function splitCardText(text: string): { title: string; badges: KanbanBadge[] } {
  const badges: KanbanBadge[] = []
  const title = text
    .replace(/(^|\s)([@#!~^])(\S+)/g, (_match, space: string, kind: KanbanBadge['kind'], value: string) => {
      badges.push({ kind, value })
      return space
    })
    .replace(/\s+/g, ' ')
    .trim()
  return { title: title || text, badges }
}

const MERMAID_PRIORITIES: Record<string, string> = {
  'very high': 'très-haute',
  high: 'haute',
  low: 'basse',
  'very low': 'très-basse'
}

export function parseMermaidMetadata(raw: string): string[] {
  const tokens: string[] = []
  for (const match of raw.matchAll(/(\w+)\s*:\s*(?:"([^"]*)"|'([^']*)'|([^,}\s]+))/g)) {
    const key = match[1].toLowerCase()
    const value = (match[2] ?? match[3] ?? match[4] ?? '').trim()
    if (!value) continue
    if (key === 'assigned') tokens.push(`@${value.replace(/\s+/g, '-')}`)
    else if (key === 'ticket') tokens.push(`#${value.replace(/\s+/g, '-')}`)
    else if (key === 'priority') {
      tokens.push(`!${MERMAID_PRIORITIES[value.toLowerCase()] ?? value.toLowerCase().replace(/\s+/g, '-')}`)
    }
  }
  return tokens
}

export function isMermaidKanban(source: string): boolean {
  return /^\s*(?:---[\s\S]*?\n---\s*\n)?\s*kanban\b/.test(source)
}

// Returns null when the source is not a Mermaid kanban diagram.
export function mermaidKanbanToMarkdown(source: string): string | null {
  if (!isMermaidKanban(source)) return null
  const body = source.replace(/^\s*---[\s\S]*?\n---\s*\n/, '')
  const lines = body.split(/\r?\n/)
  const start = lines.findIndex((line) => /^\s*kanban\b/.test(line))
  const out: string[] = []
  let columnIndent: number | null = null

  for (const line of lines.slice(start + 1)) {
    if (!line.trim() || line.trim().startsWith('%%')) continue
    const indent = line.length - line.trimStart().length
    const match = line.trim().match(/^([^\s[@]+)?\s*(?:\[(.*?)\])?\s*(?:@\{(.*)\})?\s*$/)
    if (!match) continue
    const label = (match[2] ?? match[1] ?? '').replace(/^["`]|["`]$/g, '').trim()
    if (!label) continue
    columnIndent ??= indent
    if (indent <= columnIndent) {
      if (out.length > 0) out.push('')
      out.push(`## ${cleanText(label)}`)
    } else {
      if (out.length === 0) out.push('## Sans titre')
      const metadata = match[3] ? parseMermaidMetadata(match[3]) : []
      out.push(formatCard([cleanText(label), ...metadata].join(' '), false))
    }
  }
  return out.length > 0 ? out.join('\n') : null
}
