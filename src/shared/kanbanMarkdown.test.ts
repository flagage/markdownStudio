import { describe, expect, it } from 'vitest'
import {
  addCard,
  addColumn,
  deleteColumn,
  deleteCard,
  mermaidKanbanToMarkdown,
  moveCard,
  parseKanban,
  renameColumn,
  setCardChecked,
  splitCardText,
  updateCard
} from './kanbanMarkdown'

const board = [
  'Intro libre',
  '## À faire',
  '- [ ] A @Fred',
  '  détail de A',
  '- [ ] B',
  '',
  '## En cours',
  '',
  '## Terminé',
  '- [x] C'
].join('\n')

describe('kanbanMarkdown', () => {
  it('parses columns, cards and continuation lines', () => {
    const model = parseKanban(board)
    expect(model.columns.map((column) => column.title)).toEqual(['À faire', 'En cours', 'Terminé'])
    expect(model.columns[0].cards.map((card) => card.text)).toEqual(['A @Fred', 'B'])
    expect(model.columns[0].cards[0].end - model.columns[0].cards[0].start).toBe(2)
    expect(model.columns[2].cards[0].checked).toBe(true)
  })

  it('moves a card with its description and touches only the affected lines', () => {
    expect(moveCard(board, 0, 0, 1, 0)).toBe([
      'Intro libre',
      '## À faire',
      '- [ ] B',
      '',
      '## En cours',
      '- [ ] A @Fred',
      '  détail de A',
      '',
      '## Terminé',
      '- [x] C'
    ].join('\n'))
  })

  it('reorders inside a column', () => {
    const moved = parseKanban(moveCard(board, 0, 0, 0, 1))
    expect(moved.columns[0].cards.map((card) => card.text)).toEqual(['B', 'A @Fred'])
  })

  it('adds, edits, checks and deletes cards', () => {
    let source = addCard(board, 1, '  Nouvelle   carte ')
    expect(parseKanban(source).columns[1].cards[0].text).toBe('Nouvelle carte')
    source = updateCard(source, 1, 0, 'Renommée #42')
    source = setCardChecked(source, 1, 0, true)
    expect(source).toContain('- [x] Renommée #42')
    source = deleteCard(source, 0, 0)
    expect(source).not.toContain('détail de A')
  })

  it('manages columns', () => {
    expect(addColumn(board, 'Bloqué').endsWith('\n\n## Bloqué')).toBe(true)
    expect(renameColumn(board, 1, 'Doing')).toContain('## Doing')
    expect(deleteColumn(board, 1)).not.toContain('En cours')
    expect(parseKanban(deleteColumn(board, 0)).columns).toHaveLength(2)
  })

  it('preserves CRLF line endings and ignores empty input', () => {
    const crlf = board.replaceAll('\n', '\r\n')
    expect(addCard(crlf, 1, 'X')).not.toMatch(/[^\r]\n/)
    expect(addCard(board, 0, '   ')).toBe(board)
  })

  it('extracts metadata badges without altering the text', () => {
    expect(splitCardText('Écrire @Fred #42 !haute')).toEqual({
      title: 'Écrire',
      badges: [
        { kind: '@', value: 'Fred' },
        { kind: '#', value: '42' },
        { kind: '!', value: 'haute' }
      ]
    })
  })

  it('converts a Mermaid kanban diagram', () => {
    const mermaid = [
      'kanban',
      '  todo[Backlog]',
      '    spec[Écrire les specs]@{ assigned: "Fred", ticket: "42", priority: "Very High" }',
      '  done[Terminé]',
      '    review[Valider]'
    ].join('\n')
    expect(mermaidKanbanToMarkdown(mermaid)).toBe([
      '## Backlog',
      '- [ ] Écrire les specs @Fred #42 !très-haute',
      '',
      '## Terminé',
      '- [ ] Valider'
    ].join('\n'))
    expect(mermaidKanbanToMarkdown('flowchart TD\n  A-->B')).toBeNull()
  })
})
