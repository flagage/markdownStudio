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
