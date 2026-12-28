import { describe, expect, it } from 'vitest'
import { addCard, moveCard, parseKanban, renameColumn, updateCard } from './mermaidKanban'

const SOURCE = [
  'kanban',
  '  todo[À faire]',
  '    a[Écrire]@{ assigned: "Fred" }',
  '    b[Tester]',
  '  doing[En cours]',
  '  done[Terminé]',
  '    c[Livrer]'
].join('\n')

describe('mermaid kanban editing', () => {
  it('parses columns and cards', () => {
    const model = parseKanban(SOURCE)
    expect(model.columns.map((c) => c.title)).toEqual(['À faire', 'En cours', 'Terminé'])
    expect(model.columns[0].cards[0].text).toBe('Écrire @Fred')
  })

  it('moves a card and keeps Mermaid syntax and metadata', () => {
    expect(moveCard(SOURCE, 0, 0, 1, 0)).toBe([
      'kanban',
      '  todo[À faire]',
      '    b[Tester]',
      '  doing[En cours]',
      '    a[Écrire]@{ assigned: "Fred" }',
      '  done[Terminé]',
      '    c[Livrer]'
    ].join('\n'))
  })

  it('adds, edits and renames in Mermaid format', () => {
    expect(addCard(SOURCE, 1, 'Nouveau').split('\n')[5]).toBe('    task1[Nouveau]')
    expect(updateCard(SOURCE, 0, 0, 'Rédiger @Fred').split('\n')[2]).toBe('    a[Rédiger]@{ assigned: "Fred" }')
    expect(renameColumn(SOURCE, 1, 'Actif').split('\n')[4]).toBe('  doing[Actif]')
  })
})
