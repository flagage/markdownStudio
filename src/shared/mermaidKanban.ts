import type { KanbanBoardModel, KanbanColumn, KanbanOps } from './kanbanMarkdown'
import { parseMermaidMetadata } from './kanbanMarkdown'

// Edits a Mermaid `kanban` diagram in place, so the source stays valid Mermaid.

const ITEM_PATTERN = /^([^\s[@]+)?\s*(?:\[(.*?)\])?\s*(?:@\{(.*)\})?\s*$/
const METADATA_TOKEN = /(^|\s)[@#!]\S+/g

function eolOf(source: string): string {
  return source.includes('\r\n') ? '\r\n' : '\n'
}

function indentOf(line: string): number {
  return line.length - line.trimStart().length
}

function cleanLabel(text: string): string {
  return text.replace(/[[\]]/g, (c) => (c === '[' ? '(' : ')')).replace(/\s+/g, ' ').trim()
}

function isItem(line: string): boolean {
  return line.trim() !== '' && !line.trim().startsWith('%%')
}

function headerIndex(lines: string[]): number {
  let from = 0
  if (/^\s*---\s*$/.test(lines[0] ?? '')) {
    const close = lines.findIndex((line, i) => i > 0 && /^\s*---\s*$/.test(line))
    if (close > 0) from = close + 1
  }
  const index = lines.findIndex((line, i) => i >= from && /^\s*kanban\b/.test(line))
  return index
}

interface Parsed {
  model: KanbanBoardModel
  indents: number[]
  columnIndent: number
  header: number
}

function labelOf(line: string): { id: string; label: string; metadata: string } | null {
  const match = line.trim().match(ITEM_PATTERN)
  if (!match) return null
  const label = (match[2] ?? match[1] ?? '').replace(/^["`]|["`]$/g, '').trim()
  if (!label) return null
  return { id: match[1] ?? '', label, metadata: match[3] ?? '' }
}

function parseLines(lines: string[]): Parsed {
  const columns: KanbanColumn[] = []
  const indents: number[] = []
  const header = headerIndex(lines)
  let columnIndent = -1
  let column: KanbanColumn | null = null

  for (let index = header + 1; header >= 0 && index < lines.length; index++) {
    const line = lines[index]
    if (!isItem(line)) continue
    const item = labelOf(line)
    if (!item) continue
    const indent = indentOf(line)
    if (columnIndent < 0) columnIndent = indent
    if (indent <= columnIndent) {
      column = { title: item.label, line: index, end: index + 1, cards: [] }
      columns.push(column)
    } else if (column) {
      const tokens = item.metadata ? parseMermaidMetadata(item.metadata) : []
      column.cards.push({
        checked: false,
        text: [item.label, ...tokens].join(' '),
        start: index,
        end: index + 1
      })
      indents.push(indent)
      column.end = index + 1
    }
  }
  return { model: { columns }, indents, columnIndent: Math.max(columnIndent, 0), header }
}

function split(source: string): string[] {
  return source.length === 0 ? [] : source.split(eolOf(source))
}

function apply(source: string, edit: (lines: string[], parsed: Parsed) => void): string {
  const lines = split(source)
  edit(lines, parseLines(lines))
  return lines.join(eolOf(source))
}

function cardsEnd(column: KanbanColumn): number {
  const last = column.cards[column.cards.length - 1]
  return last ? last.end : column.line + 1
}

function nextId(lines: string[], prefix: string): string {
  const text = lines.join('\n')
  let n = 1
  while (new RegExp(`(^|\\s)${prefix}${n}\\b`).test(text)) n++
  return `${prefix}${n}`
}

function withLabel(line: string, label: string): string {
  const indent = line.slice(0, indentOf(line))
  const item = labelOf(line)
  const id = item?.id && !line.includes('[') ? '' : item?.id ?? ''
  const metadata = item?.metadata ? `@{${item.metadata}}` : ''
  return `${indent}${id}[${label}]${metadata}`
}

export function parseKanban(source: string): KanbanBoardModel {
  return parseLines(split(source)).model
}

export function addCard(source: string, columnIndex: number, text: string): string {
  const label = cleanLabel(text)
  if (!label) return source
  return apply(source, (lines, { model, columnIndent }) => {
    const column = model.columns[columnIndex]
    if (!column) return
    const sibling = column.cards[0]
    const indent = sibling
      ? lines[sibling.start].slice(0, indentOf(lines[sibling.start]))
      : ' '.repeat(columnIndent + 2)
    lines.splice(cardsEnd(column), 0, `${indent}${nextId(lines, 'task')}[${label}]`)
  })
}

export function updateCard(
  source: string,
  columnIndex: number,
  cardIndex: number,
  text: string
): string {
  const label = cleanLabel(text.replace(METADATA_TOKEN, ' '))
  if (!label) return source
  return apply(source, (lines, { model }) => {
    const card = model.columns[columnIndex]?.cards[cardIndex]
    if (card) lines[card.start] = withLabel(lines[card.start], label)
  })
}

// Mermaid kanban cards have no checked state.
export function setCardChecked(source: string): string {
  return source
}

export function deleteCard(source: string, columnIndex: number, cardIndex: number): string {
  return apply(source, (lines, { model }) => {
    const card = model.columns[columnIndex]?.cards[cardIndex]
    if (card) lines.splice(card.start, 1)
  })
}

export function moveCard(
  source: string,
  fromColumn: number,
  fromIndex: number,
  toColumn: number,
  toIndex: number
): string {
  return apply(source, (lines, { model, columnIndent }) => {
    const card = model.columns[fromColumn]?.cards[fromIndex]
    if (!card || !model.columns[toColumn]) return
    const [moved] = lines.splice(card.start, 1)
    const target = parseLines(lines).model.columns[toColumn]
    if (!target) return
    const sibling = target.cards[0]
    const indent = sibling
      ? lines[sibling.start].slice(0, indentOf(lines[sibling.start]))
      : ' '.repeat(columnIndent + 2)
    const index = Math.max(0, Math.min(toIndex, target.cards.length))
    const insertAt = index < target.cards.length ? target.cards[index].start : cardsEnd(target)
    lines.splice(insertAt, 0, indent + moved.trimStart())
  })
}

export function addColumn(source: string, title: string): string {
  const label = cleanLabel(title)
  if (!label) return source
  const lines = split(source)
  const { columnIndent, header } = parseLines(lines)
  if (header < 0) return source
  while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop()
  lines.push(`${' '.repeat(columnIndent || 2)}${nextId(lines, 'col')}[${label}]`)
  return lines.join(eolOf(source))
}

export function renameColumn(source: string, columnIndex: number, title: string): string {
  const label = cleanLabel(title)
  if (!label) return source
  return apply(source, (lines, { model }) => {
    const column = model.columns[columnIndex]
    if (column) lines[column.line] = withLabel(lines[column.line], label)
  })
}

export function deleteColumn(source: string, columnIndex: number): string {
  return apply(source, (lines, { model }) => {
    const column = model.columns[columnIndex]
    if (column) lines.splice(column.line, column.end - column.line)
  })
}

export const mermaidKanbanOps: KanbanOps = {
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
