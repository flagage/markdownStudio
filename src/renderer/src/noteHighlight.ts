import { Mark, mergeAttributes } from '@tiptap/core'
import type { Editor } from '@tiptap/core'

export const NOTE_COLORS = ['yellow', 'green', 'blue', 'pink'] as const
export type NoteColor = (typeof NOTE_COLORS)[number]

export interface DocumentNote {
  id: string
  color: NoteColor
  comment: string
  text: string
  from: number
}

export function escapeNoteAttribute(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\r?\n/g, '&#10;')
}

export function unescapeNoteAttribute(value: string): string {
  return value
    .replace(/&#10;/g, '\n')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
}

function readAttribute(attributes: string, name: string): string {
  const match = new RegExp(`\\b${name}="([^"]*)"`).exec(attributes)
  return match ? unescapeNoteAttribute(match[1]) : ''
}

function normalizeColor(value: unknown): NoteColor {
  return NOTE_COLORS.includes(value as NoteColor) ? value as NoteColor : 'yellow'
}

export function createNoteId(): string {
  return `n${Math.random().toString(36).slice(2, 8)}${Date.now().toString(36).slice(-3)}`
}

// Stored in Markdown as <mark data-note-id data-color data-comment>, so the file stays portable.
export const NoteHighlight = Mark.create({
  name: 'noteHighlight',
  inclusive: false,

  addAttributes() {
    return {
      id: { default: '', parseHTML: (element) => element.getAttribute('data-note-id') ?? '' },
      color: { default: 'yellow', parseHTML: (element) => normalizeColor(element.getAttribute('data-color')) },
      comment: { default: '', parseHTML: (element) => element.getAttribute('data-comment') ?? '' }
    }
  },

  parseHTML() {
    return [{ tag: 'mark[data-note-id]' }]
  },

  renderHTML({ HTMLAttributes }) {
    const color = normalizeColor(HTMLAttributes.color)
    return ['mark', mergeAttributes({
      class: `note-mark note-${color}`,
      'data-note-id': HTMLAttributes.id,
      'data-color': color,
      'data-comment': HTMLAttributes.comment,
      title: HTMLAttributes.comment || undefined
    }), 0]
  },

  parseMarkdown(token, helpers) {
    const attributes = (token as unknown as { attributes: string }).attributes
    return helpers.applyMark(this.name || 'noteHighlight', helpers.parseInline(token.tokens || []), {
      id: readAttribute(attributes, 'data-note-id'),
      color: normalizeColor(readAttribute(attributes, 'data-color')),
      comment: readAttribute(attributes, 'data-comment')
    })
  },

  renderMarkdown(node, helpers) {
    const { id, color, comment } = node.attrs as { id: string; color: string; comment: string }
    const commentAttribute = comment ? ` data-comment="${escapeNoteAttribute(comment)}"` : ''
    return `<mark data-note-id="${escapeNoteAttribute(id)}" data-color="${normalizeColor(color)}"${commentAttribute}>${helpers.renderChildren(node)}</mark>`
  },

  markdownTokenizer: {
    name: 'noteHighlight',
    level: 'inline',
    start(src) {
      return src.toLowerCase().indexOf('<mark data-note-id')
    },
    tokenize(src, _tokens, lexer) {
      const opening = /^<mark data-note-id="[^"]*"[^>]*>/i.exec(src)
      if (!opening) return undefined

      const delimiters = /\\[\s\S]|`+|<\/mark>/gi
      delimiters.lastIndex = opening[0].length

      let match = delimiters.exec(src)
      while (match) {
        if (match[0].startsWith('`')) {
          const codeSpan = /^(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/.exec(src.slice(match.index))
          if (codeSpan) delimiters.lastIndex = match.index + codeSpan[0].length
        } else if (!match[0].startsWith('\\')) {
          const text = src.slice(opening[0].length, match.index)
          if (!text) return undefined
          return {
            type: 'noteHighlight',
            raw: src.slice(0, delimiters.lastIndex),
            text,
            attributes: opening[0],
            tokens: lexer.inlineTokens(text)
          }
        }
        match = delimiters.exec(src)
      }
      return undefined
    }
  }
})

export function collectNotes(editor: Editor): DocumentNote[] {
  const notes = new Map<string, DocumentNote>()
  editor.state.doc.descendants((node, position) => {
    if (!node.isText) return
    const mark = node.marks.find((candidate) => candidate.type.name === 'noteHighlight')
    if (!mark) return
    const id = mark.attrs.id as string
    const existing = notes.get(id)
    if (existing) existing.text += node.text ?? ''
    else {
      notes.set(id, {
        id,
        color: normalizeColor(mark.attrs.color),
        comment: mark.attrs.comment as string,
        text: node.text ?? '',
        from: position
      })
    }
  })
  return [...notes.values()]
}

function forEachNoteRange(editor: Editor, id: string, callback: (from: number, to: number) => void) {
  editor.state.doc.descendants((node, position) => {
    if (node.isText && node.marks.some((mark) => mark.type.name === 'noteHighlight' && mark.attrs.id === id)) {
      callback(position, position + node.nodeSize)
    }
  })
}

export function addNote(editor: Editor, color: NoteColor): string | null {
  if (editor.state.selection.empty) return null
  const id = createNoteId()
  editor.chain().focus().setMark('noteHighlight', { id, color, comment: '' }).run()
  return id
}

export function updateNote(editor: Editor, id: string, attrs: Partial<Pick<DocumentNote, 'color' | 'comment'>>) {
  const markType = editor.schema.marks.noteHighlight
  const transaction = editor.state.tr
  forEachNoteRange(editor, id, (from, to) => {
    const current = editor.state.doc.nodeAt(from)?.marks.find((mark) => mark.type === markType)
    if (!current) return
    transaction.removeMark(from, to, current).addMark(from, to, markType.create({ ...current.attrs, ...attrs }))
  })
  editor.view.dispatch(transaction)
}

export function removeNote(editor: Editor, id: string) {
  const markType = editor.schema.marks.noteHighlight
  const transaction = editor.state.tr
  forEachNoteRange(editor, id, (from, to) => {
    transaction.removeMark(from, to, markType)
  })
  editor.view.dispatch(transaction)
}

export function selectNote(editor: Editor, id: string) {
  let first = -1
  let last = -1
  forEachNoteRange(editor, id, (from, to) => {
    if (first < 0) first = from
    last = to
  })
  if (first >= 0) editor.chain().focus().setTextSelection({ from: first, to: last }).scrollIntoView().run()
}
