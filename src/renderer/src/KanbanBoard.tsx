import { useState } from 'react'
import type { DragEvent, KeyboardEvent } from 'react'
import { markdownKanbanOps, splitCardText } from '../../shared/kanbanMarkdown'
import type { KanbanOps } from '../../shared/kanbanMarkdown'

interface KanbanBoardProps {
  source: string
  onChange: (source: string) => void
  readOnly?: boolean
  ops?: KanbanOps
  showChecks?: boolean
}

interface DragState {
  column: number
  card: number
}

type Editing = { kind: 'card'; column: number; card: number } |
  { kind: 'column'; column: number } | null

export default function KanbanBoard({
  source,
  onChange,
  readOnly = false,
  ops = markdownKanbanOps,
  showChecks = true
}: KanbanBoardProps) {
  const { addCard, addColumn, deleteCard, deleteColumn, moveCard, parseKanban, renameColumn, setCardChecked, updateCard } = ops
  const model = parseKanban(source)
  const [drag, setDrag] = useState<DragState | null>(null)
  const [dropTarget, setDropTarget] = useState<{ column: number; index: number } | null>(null)
  const [editing, setEditing] = useState<Editing>(null)
  const [adding, setAdding] = useState<number | null>(null)
  const [draft, setDraft] = useState('')
  const [addingColumn, setAddingColumn] = useState(false)

  function commit(next: string) {
    if (next !== source) onChange(next)
  }

  function finishDrag() {
    setDrag(null)
    setDropTarget(null)
  }

  function dropAt(event: DragEvent, column: number, index: number) {
    event.preventDefault()
    event.stopPropagation()
    if (drag) {
      // Removing the card first shifts the target index inside the same column.
      const adjusted = drag.column === column && drag.card < index ? index - 1 : index
      commit(moveCard(source, drag.column, drag.card, column, adjusted))
    }
    finishDrag()
  }

  function overCard(event: DragEvent<HTMLElement>, column: number, index: number) {
    if (!drag) return
    event.preventDefault()
    event.stopPropagation()
    const rect = event.currentTarget.getBoundingClientRect()
    const after = event.clientY > rect.top + rect.height / 2
    setDropTarget({ column, index: after ? index + 1 : index })
  }

  function startEdit(next: Editing, value: string) {
    setEditing(next)
    setDraft(value)
  }

  function submitCard(column: number, card: number) {
    commit(updateCard(source, column, card, draft))
    setEditing(null)
  }

  function submitColumn(column: number) {
    commit(renameColumn(source, column, draft))
    setEditing(null)
  }

  function submitNewCard(column: number, keepOpen: boolean) {
    commit(addCard(source, column, draft))
    setDraft('')
    if (!keepOpen) setAdding(null)
  }

  function submitNewColumn() {
    commit(addColumn(source, draft))
    setDraft('')
    setAddingColumn(false)
  }

  function onKey(event: KeyboardEvent<HTMLInputElement>, submit: () => void, cancel: () => void) {
    event.stopPropagation()
    if (event.key === 'Enter') {
      event.preventDefault()
      submit()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      cancel()
    }
  }

  return (
    <div className="kanban-board" role="group" aria-label="Tableau Kanban">
      {model.columns.map((column, columnIndex) => (
        <section
          key={`${column.line}-${columnIndex}`}
          className={`kanban-column kanban-column-tone-${columnIndex % 8}${dropTarget?.column === columnIndex ? ' is-drop-target' : ''}${readOnly ? ' is-read-only' : ''}`}
          onDragOver={(event) => {
            if (readOnly || !drag) return
            event.preventDefault()
            setDropTarget({ column: columnIndex, index: column.cards.length })
          }}
          onDrop={(event) => dropAt(event, columnIndex, dropTarget?.column === columnIndex
            ? dropTarget.index
            : column.cards.length)}
        >
          <header className="kanban-column-header">
            {editing?.kind === 'column' && editing.column === columnIndex ? (
              <input
                autoFocus
                value={draft}
                aria-label="Nom de la colonne"
                onChange={(event) => setDraft(event.target.value)}
                onBlur={() => submitColumn(columnIndex)}
                onKeyDown={(event) => onKey(event, () => submitColumn(columnIndex), () => setEditing(null))}
              />
            ) : (
              <h3
                title="Double-clic pour renommer"
                onDoubleClick={() => {
                  if (!readOnly) startEdit({ kind: 'column', column: columnIndex }, column.title)
                }}
              >
                {column.title}
              </h3>
            )}
            <span className="kanban-count">{column.cards.length}</span>
            <button
              type="button"
              className="kanban-icon-button"
              title="Supprimer la colonne"
              aria-label={`Supprimer la colonne ${column.title}`}
              onClick={() => {
                if (column.cards.length === 0 ||
                  window.confirm(`Supprimer la colonne « ${column.title} » et ses ${column.cards.length} carte(s) ?`)) {
                  commit(deleteColumn(source, columnIndex))
                }
              }}
            >
              ×
            </button>
          </header>
          <div className="kanban-cards">
            {column.cards.map((card, cardIndex) => {
              const { title, badges } = splitCardText(card.text)
              const isEditing = editing?.kind === 'card' &&
                editing.column === columnIndex && editing.card === cardIndex
              const showBefore = dropTarget?.column === columnIndex && dropTarget.index === cardIndex
              return (
                <div key={`${card.start}-${cardIndex}`}>
                  {showBefore && <div className="kanban-drop-indicator" />}
                  <article
                    className={`kanban-card${card.checked ? ' is-done' : ''}${
                      drag?.column === columnIndex && drag.card === cardIndex ? ' is-dragging' : ''}`}
                    draggable={!readOnly && !isEditing}
                    onDragStart={(event) => {
                      if (readOnly) return
                      event.dataTransfer.effectAllowed = 'move'
                      event.dataTransfer.setData('text/plain', card.text)
                      setDrag({ column: columnIndex, card: cardIndex })
                    }}
                    onDragEnd={finishDrag}
                    onDragOver={(event) => overCard(event, columnIndex, cardIndex)}
                    onDrop={(event) => dropAt(event, columnIndex, dropTarget?.column === columnIndex
                      ? dropTarget.index
                      : cardIndex)}
                  >
                    {showChecks && <input
                      type="checkbox"
                      checked={card.checked}
                      disabled={readOnly}
                      aria-label={`Terminer ${title}`}
                      onChange={(event) =>
                        commit(setCardChecked(source, columnIndex, cardIndex, event.target.checked))}
                    />}
                    <div className="kanban-card-body">
                      {isEditing ? (
                        <input
                          autoFocus
                          value={draft}
                          aria-label="Texte de la carte"
                          onChange={(event) => setDraft(event.target.value)}
                          onBlur={() => submitCard(columnIndex, cardIndex)}
                          onKeyDown={(event) =>
                            onKey(event, () => submitCard(columnIndex, cardIndex), () => setEditing(null))}
                        />
                      ) : (
                        <span
                          className="kanban-card-title"
                          title="Double-clic pour modifier"
                          onDoubleClick={() => {
                            if (!readOnly) startEdit({ kind: 'card', column: columnIndex, card: cardIndex }, card.text)
                          }}
                        >
                          {title}
                        </span>
                      )}
                      {badges.length > 0 && (
                        <div className="kanban-badges">
                          {badges.map((badge, index) => (
                            <span key={index} className={`kanban-badge kanban-badge-${badge.kind === '@' ? 'who' : badge.kind === '!' ? 'priority' : 'meta'}`}>
                              {badge.kind}{badge.value}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      className="kanban-icon-button"
                      title="Supprimer la carte"
                      aria-label={`Supprimer ${title}`}
                      onClick={() => commit(deleteCard(source, columnIndex, cardIndex))}
                    >
                      ×
                    </button>
                  </article>
                </div>
              )
            })}
            {dropTarget?.column === columnIndex && dropTarget.index >= column.cards.length && (
              <div className="kanban-drop-indicator" />
            )}
          </div>
          {adding === columnIndex ? (
            <input
              autoFocus
              className="kanban-add-input"
              value={draft}
              placeholder="Nouvelle carte (@personne #ticket !priorité ~date)"
              onChange={(event) => setDraft(event.target.value)}
              onBlur={() => { submitNewCard(columnIndex, false) }}
              onKeyDown={(event) => onKey(event, () => submitNewCard(columnIndex, true), () => {
                setDraft('')
                setAdding(null)
              })}
            />
          ) : (
            <button
              type="button"
              className="kanban-add-button"
              onClick={() => { setDraft(''); setAdding(columnIndex) }}
            >
              + Ajouter une carte
            </button>
          )}
        </section>
      ))}
      <div className="kanban-column kanban-new-column">
        {addingColumn ? (
          <input
            autoFocus
            value={draft}
            placeholder="Nom de la colonne"
            onChange={(event) => setDraft(event.target.value)}
            onBlur={submitNewColumn}
            onKeyDown={(event) => onKey(event, submitNewColumn, () => {
              setDraft('')
              setAddingColumn(false)
            })}
          />
        ) : (
          <button type="button" className="kanban-add-button" onClick={() => { setDraft(''); setAddingColumn(true) }}>
            + Ajouter une colonne
          </button>
        )}
      </div>
    </div>
  )
}
