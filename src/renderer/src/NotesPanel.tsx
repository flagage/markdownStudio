import { useEffect, useRef } from 'react'
import { NOTE_COLORS, type DocumentNote, type NoteColor } from './noteHighlight'

const colorLabels: Record<NoteColor, string> = {
  yellow: 'Jaune',
  green: 'Vert',
  blue: 'Bleu',
  pink: 'Rose'
}

export default function NotesPanel({
  notes,
  activeId,
  onActivate,
  onFocusNote,
  onChange,
  onDelete
}: {
  notes: DocumentNote[]
  activeId: string | null
  onActivate: (id: string) => void
  onFocusNote: (id: string) => void
  onChange: (id: string, attrs: Partial<Pick<DocumentNote, 'color' | 'comment'>>) => void
  onDelete: (id: string) => void
}) {
  const activeCardRef = useRef<HTMLElement>(null)

  useEffect(() => {
    activeCardRef.current?.scrollIntoView({ block: 'nearest' })
  }, [activeId])

  return (
    <aside className="notes-panel" aria-label="Notes du document">
      <div className="notes-panel-header">
        <strong>Notes</strong>
        <span className="notes-panel-count" aria-live="polite">{notes.length}</span>
      </div>
      {notes.length === 0 ? (
        <p className="notes-panel-empty">
          Sélectionne du texte puis clique sur « Annoter » pour le surligner et ajouter un commentaire.
        </p>
      ) : (
        <div className="notes-panel-list">
          {notes.map((note) => {
            const active = note.id === activeId
            return (
              <article
                key={note.id}
                ref={active ? activeCardRef : undefined}
                className={`note-card ${active ? 'active' : ''}`}
              >
                <button type="button" className={`note-quote note-${note.color}`} onClick={() => onActivate(note.id)}>
                  {note.text.length > 120 ? `${note.text.slice(0, 120)}…` : note.text}
                </button>
                <textarea
                  className="note-comment"
                  aria-label="Commentaire"
                  placeholder="Ajouter un commentaire…"
                  rows={active ? 4 : 2}
                  value={note.comment}
                  autoFocus={active}
                  onFocus={() => onFocusNote(note.id)}
                  onChange={(event) => onChange(note.id, { comment: event.target.value })}
                />
                <div className="note-actions">
                  <span className="note-colors" role="group" aria-label="Couleur">
                    {NOTE_COLORS.map((color) => (
                      <button
                        key={color}
                        type="button"
                        className={`note-color note-${color} ${note.color === color ? 'selected' : ''}`}
                        title={colorLabels[color]}
                        aria-label={colorLabels[color]}
                        aria-pressed={note.color === color}
                        onClick={() => onChange(note.id, { color })}
                      />
                    ))}
                  </span>
                  <button type="button" className="note-delete" onClick={() => onDelete(note.id)}>Supprimer</button>
                </div>
              </article>
            )
          })}
        </div>
      )}
    </aside>
  )
}
