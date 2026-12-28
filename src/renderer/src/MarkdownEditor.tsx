import { useEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import CodeBlock from '@tiptap/extension-code-block'
import { Markdown } from '@tiptap/markdown'
import { EditorContent, NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer, useEditor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { Extension, InputRule, mergeAttributes, Node as TiptapNode } from '@tiptap/core'
import type { Editor as TiptapEditor, NodeViewProps } from '@tiptap/core'
import { Fragment } from '@tiptap/pm/model'
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { EditorView } from '@tiptap/pm/view'
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table'
import Image, { inputRegex as imageInputRegex } from '@tiptap/extension-image'
import type { ImageOptions } from '@tiptap/extension-image'
import TaskItem from '@tiptap/extension-task-item'
import TaskList from '@tiptap/extension-task-list'
import { convertEmojiShortcodes, getEmojiShortcode } from './markdownEmoji'
import MermaidDiagram from './MermaidDiagram'
import KanbanBoard from './KanbanBoard'
import NotesPanel from './NotesPanel'
import {
  addNote,
  collectNotes,
  type DocumentNote,
  NoteHighlight,
  type NoteColor,
  removeNote,
  selectNote,
  updateNote
} from './noteHighlight'
import { getMermaidSyntaxHelp, mermaidTemplates } from './mermaidTemplates'
import { markdownColumnsTokenizer } from '../../shared/columnsMarkdown'
import { KANBAN_TEMPLATE, isMermaidKanban, mermaidKanbanToMarkdown } from '../../shared/kanbanMarkdown'
import { mermaidKanbanOps } from '../../shared/mermaidKanban'
import {
  analyzeFrenchText,
  findFrenchLearningAnchorOffset,
  FRENCH_LEARNING_MAX_CHARS,
  FRENCH_LEARNING_MAX_LINES,
  getFrenchLearningWindow,
  type FrenchCorrection
} from './frenchWritingAssistant'

interface SearchHighlightState {
  query: string
  decorations: DecorationSet
}

const searchHighlightPluginKey = new PluginKey<SearchHighlightState>('searchHighlight')

const frenchCorrectionHighlightPluginKey = new PluginKey<DecorationSet>('frenchCorrectionHighlight')

const FRENCH_CORRECTION_DEBOUNCE_MS = 250

interface FrenchCorrectionHighlightMeta {
  corrections: FrenchCorrection[]
  position: number
}

function getFrenchLearningCursorOffset(editor: TiptapEditor, markdown: string, position: number): number {
  const doc = editor.state.doc
  const safePosition = Math.max(0, Math.min(doc.content.size, position))
  const resolvedPosition = doc.resolve(safePosition)
  const textblock = resolvedPosition.parent
  const approximateOffset = doc.content.size > 0
    ? safePosition / doc.content.size * markdown.length
    : 0

  if (!textblock.isTextblock) return approximateOffset

  const textContent = textblock.textContent
  let anchor = ''
  let cursorInAnchor = resolvedPosition.parentOffset
  if (textContent.length > 512) {
    const anchorStart = Math.max(0, resolvedPosition.parentOffset - 64)
    const anchorEnd = Math.min(textContent.length, resolvedPosition.parentOffset + 64)
    anchor = textContent.slice(anchorStart, anchorEnd)
    cursorInAnchor = resolvedPosition.parentOffset - anchorStart
  } else {
    anchor = editor.markdown?.serialize(textblock.toJSON()) ?? textContent
    const partialMarkdown = editor.markdown?.serialize(
      textblock.cut(0, resolvedPosition.parentOffset).toJSON()
    ) ?? textContent.slice(0, resolvedPosition.parentOffset)
    cursorInAnchor = 0
    while (
      cursorInAnchor < anchor.length &&
      cursorInAnchor < partialMarkdown.length &&
      anchor[cursorInAnchor] === partialMarkdown[cursorInAnchor]
    ) {
      cursorInAnchor += 1
    }
  }

  const anchorOffset = findFrenchLearningAnchorOffset(
    markdown,
    anchor,
    approximateOffset - cursorInAnchor
  )
  return Math.max(0, Math.min(markdown.length, anchorOffset + cursorInAnchor))
}

function createFrenchCorrectionDecorations(
  doc: Parameters<typeof DecorationSet.create>[0],
  corrections: FrenchCorrection[],
  position: number
) {
  if (corrections.length === 0) return DecorationSet.empty

  const remaining = new Map<string, number>()
  const decorations: Decoration[] = []
  let scannedCharacters = 0
  const scanStart = Math.max(0, position - Math.floor(FRENCH_LEARNING_MAX_CHARS / 2))
  const scanEnd = Math.min(doc.content.size, scanStart + FRENCH_LEARNING_MAX_CHARS + FRENCH_LEARNING_MAX_LINES * 4)
  doc.nodesBetween(scanStart, scanEnd, (node, nodePosition) => {
    if (!node.isTextblock) return
    node.descendants((child, childPosition) => {
      if (!child.isText || !child.text) return
      if (scannedCharacters >= FRENCH_LEARNING_MAX_CHARS) return false
      const textPosition = nodePosition + 1 + childPosition
      const startInText = Math.max(0, scanStart - textPosition)
      const endInText = Math.min(
        child.text.length,
        scanEnd - textPosition,
        startInText + FRENCH_LEARNING_MAX_CHARS - scannedCharacters
      )
      if (endInText <= startInText) return
      const text = child.text.slice(startInText, endInText)
      scannedCharacters += text.length
      for (const correction of corrections) {
        const word = correction.original
        if (!word) continue
        const occurrence = remaining.get(correction.id) ?? 0
        const fromInText = text.indexOf(word, occurrence)
        if (fromInText < 0) continue
        decorations.push(Decoration.inline(
          textPosition + startInText + fromInText,
          textPosition + startInText + fromInText + word.length,
          {
            class: `french-correction-highlight correction-${correction.category}`,
            title: `${correction.category} : ${correction.explanation}`
          }
        ))
        remaining.set(correction.id, fromInText + word.length)
      }
      return scannedCharacters < FRENCH_LEARNING_MAX_CHARS
    })
  })

  return DecorationSet.create(doc, decorations)
}

const FrenchCorrectionHighlight = Extension.create({
  name: 'frenchCorrectionHighlight',

  addProseMirrorPlugins() {
    return [new Plugin<DecorationSet>({
      key: frenchCorrectionHighlightPluginKey,
      state: {
        init: () => DecorationSet.empty,
        apply: (transaction, current, _oldState, newState) => {
          const update: unknown = transaction.getMeta(frenchCorrectionHighlightPluginKey)
          if (update && typeof update === 'object' && 'corrections' in update) {
            const highlight = update as FrenchCorrectionHighlightMeta
            return createFrenchCorrectionDecorations(newState.doc, highlight.corrections, highlight.position)
          }
          return transaction.docChanged
            ? current.map(transaction.mapping, newState.doc)
            : current
        }
      },
      props: {
        decorations: (state) => frenchCorrectionHighlightPluginKey.getState(state) ?? null
      }
    })]
  }
})

function createSearchHighlightDecorations(doc: Parameters<typeof DecorationSet.create>[0], query: string) {
  if (!query) return DecorationSet.empty

  const escapedQuery = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(
    `(^|[^\\p{L}\\p{N}\\p{M}_])(${escapedQuery})(?=$|[^\\p{L}\\p{N}\\p{M}_])`,
    'giu'
  )
  const decorations: Decoration[] = []

  doc.descendants((block, blockPosition) => {
    if (!block.isTextblock) return
    let text = ''
    let runStart = -1
    let runEnd = -1

    const addRunDecorations = () => {
      if (!text || runStart < 0) return
      for (const match of text.matchAll(pattern)) {
        const from = runStart + (match.index ?? 0) + match[1].length
        decorations.push(Decoration.inline(from, from + match[2].length, {
          class: 'search-highlight'
        }))
      }
    }

    block.descendants((child, childPosition) => {
      if (!child.isText || !child.text) {
        runEnd = -1
        return
      }
      const position = blockPosition + 1 + childPosition
      if (position !== runEnd) {
        addRunDecorations()
        text = child.text
        runStart = position
      } else {
        text += child.text
      }
      runEnd = position + child.nodeSize
    })
    addRunDecorations()
    return false
  })

  return DecorationSet.create(doc, decorations)
}

const SearchHighlight = Extension.create({
  name: 'searchHighlight',

  addProseMirrorPlugins() {
    return [new Plugin<SearchHighlightState>({
      key: searchHighlightPluginKey,
      state: {
        init: () => ({ query: '', decorations: DecorationSet.empty }),
        apply: (transaction, current, _oldState, newState) => {
          const nextQuery: unknown = transaction.getMeta(searchHighlightPluginKey)
          if (typeof nextQuery === 'string') {
            return {
              query: nextQuery,
              decorations: createSearchHighlightDecorations(newState.doc, nextQuery)
            }
          }
          if (transaction.docChanged) {
            return {
              ...current,
              decorations: createSearchHighlightDecorations(newState.doc, current.query)
            }
          }
          return current
        }
      },
      props: {
        decorations: (state) => searchHighlightPluginKey.getState(state)?.decorations ?? null
      }
    })]
  }
})

function KanbanCodeBlockView({ node, editor, getPos }: NodeViewProps) {
  const [editing, setEditing] = useState(false)

  function replaceSource(source: string) {
    const pos = getPos()
    if (typeof pos !== 'number') return
    const { state, view } = editor
    const from = pos + 1
    const to = from + node.content.size
    const transaction = source
      ? state.tr.replaceWith(from, to, state.schema.text(source))
      : state.tr.delete(from, to)
    view.dispatch(transaction)
  }

  return (
    <NodeViewWrapper className="code-block-node kanban-node">
      <div className="mermaid-heading">
        <span>{editing ? 'MARKDOWN DU TABLEAU KANBAN' : 'TABLEAU KANBAN'}</span>
        <button type="button" onClick={() => setEditing(!editing)}>
          {editing ? 'Terminer' : 'Modifier le Markdown'}
        </button>
      </div>
      {!editing && <KanbanBoard source={node.textContent} onChange={replaceSource} />}
      <NodeViewContent className={`code-block-content ${editing ? '' : 'hidden-code'}`} />
    </NodeViewWrapper>
  )
}

function MermaidCodeBlockView(props: NodeViewProps) {
  if (props.node.attrs.language === 'kanban') return <KanbanCodeBlockView {...props} />
  return <DiagramCodeBlockView {...props} />
}

function DiagramCodeBlockView({ node, editor, getPos }: NodeViewProps) {
  const [editing, setEditing] = useState(false)
  const kanbanMarkdown = node.attrs.language === 'mermaid'
    ? mermaidKanbanToMarkdown(node.textContent)
    : null

  function convertToMarkdownKanban() {
    const pos = getPos()
    if (kanbanMarkdown === null || typeof pos !== 'number') return
    const { state, view } = editor
    const from = pos + 1
    const transaction = state.tr
      .replaceWith(from, from + node.content.size, state.schema.text(kanbanMarkdown))
      .setNodeMarkup(pos, undefined, { ...node.attrs, language: 'kanban' })
    view.dispatch(transaction)
  }
  function replaceMermaidSource(source: string) {
    const pos = getPos()
    if (typeof pos !== 'number') return
    const { state, view } = editor
    const from = pos + 1
    view.dispatch(state.tr.replaceWith(from, from + node.content.size, state.schema.text(source)))
  }
  const isMermaid = node.attrs.language === 'mermaid'
  const isKanban = isMermaid && isMermaidKanban(node.textContent)
  const syntaxHelp = isMermaid ? getMermaidSyntaxHelp(node.textContent) : null
  const syntaxExample = syntaxHelp
    ? mermaidTemplates.find(({ id }) => id === syntaxHelp.templateId)?.code
    : null

  return (
    <NodeViewWrapper className={`code-block-node ${isMermaid ? 'mermaid-node' : ''}`}>
      {isMermaid && !editing && (
        <div className="mermaid-preview">
          <div className="mermaid-heading">
            <span>DIAGRAMME MERMAID</span>
            <span>
              {kanbanMarkdown !== null && (
                <button
                  type="button"
                  title="Remplace le diagramme par un tableau Kanban éditable (annulable avec Ctrl+Z)"
                  onClick={convertToMarkdownKanban}
                >
                  Convertir en Kanban Markdown
                </button>
              )}
              <button type="button" onClick={() => setEditing(true)}>Modifier le code</button>
            </span>
          </div>
          {isKanban
            ? (
              <KanbanBoard
                source={node.textContent}
                onChange={replaceMermaidSource}
                ops={mermaidKanbanOps}
                showChecks={false}
              />
            )
            : <MermaidDiagram chart={node.textContent} />}
        </div>
      )}
      {isMermaid && editing ? (
        <>
          <div className="mermaid-heading mermaid-edit-heading">
            <span>MODIFICATION DU DIAGRAMME</span>
            <button type="button" onClick={() => setEditing(false)}>Terminer</button>
          </div>
          <div className="mermaid-edit-layout">
            <section className="mermaid-code-pane">
              <div className="mermaid-pane-heading">Code Mermaid</div>
              <NodeViewContent className="code-block-content mermaid-code-content" />
            </section>
            <section className="mermaid-live-preview" aria-label="Aperçu Mermaid en direct">
              <div className="mermaid-pane-heading">Aperçu en direct</div>
              <MermaidDiagram chart={node.textContent} />
            </section>
          </div>
          <aside className="mermaid-syntax-help">
            <strong>Aide syntaxe — {syntaxHelp?.label ?? 'Mermaid'}</strong>
            <p>
              {syntaxHelp
                ? syntaxHelp.syntax.split('`').map((part, index) =>
                  index % 2 === 1 ? <code key={index}>{part}</code> : part
                )
                : 'Commence par le mot-clé du type de diagramme, puis ajoute une instruction par ligne.'}
            </p>
            {syntaxHelp?.sections?.map((section, index) => (
              <details key={section.heading} open={index === 0}>
                <summary>{section.heading}</summary>
                <p>
                  {section.body.split('`').map((part, partIndex) =>
                    partIndex % 2 === 1 ? <code key={partIndex}>{part}</code> : part
                  )}
                </p>
                {section.example && <pre>{section.example.replaceAll('\\n', '\n')}</pre>}
              </details>
            ))}
            {syntaxExample && (
              <details>
                <summary>Voir un exemple complet pour ce type</summary>
                <pre>{syntaxExample}</pre>
              </details>
            )}
          </aside>
        </>
      ) : (
        <NodeViewContent className={`code-block-content ${isMermaid ? 'hidden-code' : ''}`} />
      )}
    </NodeViewWrapper>
  )
}

const MarkdownCodeBlock = CodeBlock.extend({
  addNodeView() {
    return ReactNodeViewRenderer(MermaidCodeBlockView)
  }
})

export function handleEditorTabKey(view: EditorView, event: KeyboardEvent): boolean {
  if (event.key !== 'Tab' || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) {
    return false
  }

  event.preventDefault()
  view.dispatch(view.state.tr.insertText('\t'))
  return true
}

const MarkdownColumn = TiptapNode.create({
  name: 'markdownColumn',
  group: 'block',
  content: 'block+',
  defining: true,

  parseHTML() {
    return [{ tag: 'div[data-type="markdown-column"]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, {
      'data-type': 'markdown-column',
      class: 'markdown-column'
    }), 0]
  }
})

const MarkdownColumns = TiptapNode.create({
  name: 'markdownColumns',
  group: 'block',
  content: 'markdownColumn markdownColumn',
  defining: true,
  isolating: true,
  markdownTokenName: 'markdownColumns',
  markdownTokenizer: markdownColumnsTokenizer,

  parseHTML() {
    return [{ tag: 'div[data-type="markdown-columns"]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, {
      'data-type': 'markdown-columns',
      class: 'markdown-columns'
    }), 0]
  },

  parseMarkdown(token, helpers) {
    if (!Array.isArray(token.columnTokens) || token.columnTokens.length !== 2) return []
    return helpers.createNode('markdownColumns', {}, token.columnTokens.map((tokens) => {
      const content = helpers.parseChildren(tokens)
      return helpers.createNode('markdownColumn', {}, content.length > 0
        ? content
        : [{ type: 'paragraph' }])
    }))
  },

  renderMarkdown(node, helpers) {
    const columns = node.content ?? []
    return `::: columns\n${columns.map((column) =>
      `::: column\n${helpers.renderChildren(column.content ?? [], '\n\n')}`
    ).join('\n')}\n:::`
  }
})

const MarkdownTaskItem = TaskItem.extend({
  addInputRules() {
    const taskListInputRule = new InputRule({
      find: /^\[([ xX])\]\s$/,
      handler: ({ state, range, match }) => {
        const $position = state.doc.resolve(range.to)
        let itemDepth = -1

        for (let depth = $position.depth; depth > 0; depth -= 1) {
          if (
            $position.node(depth).type.name === 'listItem' &&
            $position.node(depth - 1).type.name === 'bulletList'
          ) {
            itemDepth = depth
            break
          }
        }

        if (itemDepth < 0) return null

        const listPosition = $position.before(itemDepth - 1)
        const listNode = state.doc.nodeAt(listPosition)
        const taskListType = state.schema.nodes.taskList
        const taskItemType = state.schema.nodes.taskItem
        if (!listNode || !taskListType || !taskItemType) return null

        const itemPosition = $position.before(itemDepth)
        let targetItemIndex = -1
        let offset = 0
        for (let index = 0; index < listNode.childCount; index += 1) {
          const item = listNode.child(index)
          if (item.type.name !== 'listItem') return null
          if (listPosition + 1 + offset === itemPosition) targetItemIndex = index
          offset += item.nodeSize
        }
        if (targetItemIndex < 0) return null

        const tr = state.tr
        tr.delete(range.from, range.to)
        const updatedList = tr.doc.nodeAt(listPosition)
        if (!updatedList) return null

        const bulletListType = state.schema.nodes.bulletList
        if (!bulletListType) return null

        const previousItems = Array.from(
          { length: targetItemIndex },
          (_, index) => updatedList.child(index)
        )
        const nextItems = Array.from(
          { length: updatedList.childCount - targetItemIndex - 1 },
          (_, index) => updatedList.child(targetItemIndex + index + 1)
        )
        const targetItem = updatedList.child(targetItemIndex)
        const taskItem = taskItemType.create(
          { checked: match[1].toLowerCase() === 'x' },
          targetItem.content,
          targetItem.marks
        )
        const taskList = taskListType.create(updatedList.attrs, [taskItem], updatedList.marks)
        const replacementLists = []
        if (previousItems.length) {
          replacementLists.push(
            bulletListType.create(updatedList.attrs, previousItems, updatedList.marks)
          )
        }
        replacementLists.push(taskList)
        if (nextItems.length) {
          replacementLists.push(
            bulletListType.create(updatedList.attrs, nextItems, updatedList.marks)
          )
        }
        const precedingListSize = replacementLists[0] === taskList ? 0 : replacementLists[0].nodeSize
        const targetCursorPosition = listPosition + precedingListSize + 3
        tr.replaceWith(
          listPosition,
          listPosition + updatedList.nodeSize,
          Fragment.fromArray(replacementLists)
        )
        tr.setSelection(TextSelection.create(tr.doc, targetCursorPosition))
      }
    })

    return [taskListInputRule, ...(this.parent?.() ?? [])]
  }
})

const EmojiShortcodes = Extension.create({
  name: 'emojiShortcodes',

  addInputRules() {
    return [new InputRule({
      find: /(?<![\\\w:]):([a-z0-9_+-]+):$/i,
      handler: ({ state, range, match }) => {
        const $position = state.doc.resolve(range.from)
        if ($position.parent.type.spec.code || $position.marks().some(({ type }) => type.name === 'code')) return
        const emoji = getEmojiShortcode(match[1])
        if (emoji) state.tr.insertText(emoji, range.from, range.to)
      }
    })]
  }
})

const MarkdownImage = Image.extend<ImageOptions & { baseUrl: string }>({
  addOptions() {
    return {
      inline: false,
      allowBase64: false,
      HTMLAttributes: {},
      resize: false,
      ...this.parent?.(),
      baseUrl: ''
    }
  },
  renderHTML({ HTMLAttributes }) {
    const src = HTMLAttributes.src
    const absoluteSrc = typeof src === 'string' &&
      !/^(?:[a-z][a-z\d+.-]*:|\/)/i.test(src) &&
      this.options.baseUrl
      ? new URL(src, this.options.baseUrl).href
      : src
    return [
      'img',
      mergeAttributes(this.options.HTMLAttributes, HTMLAttributes, { src: absoluteSrc })
    ]
  },
  addInputRules() {
    return [
      new InputRule({
        find: imageInputRegex,
        handler: ({ state, range, match }) => {
          const [, , alt, src, title] = match
          const image = this.type.create({ src, alt, title })
          const { tr } = state
          tr.insert(range.from - 1, image)
          tr.delete(tr.mapping.map(range.from), tr.mapping.map(range.to))
        }
      })
    ]
  }
})

function normalizeCodeFenceIndentation(markdown: string): string {
  return markdown.replace(/^ {1,3}(`{3,}|~{3,})([^\n]*)$/gm, '$1$2')
}

function normalizeAtxHeadingSpacing(markdown: string): string {
  let fence: { marker: '`' | '~'; length: number } | null = null

  return markdown.split('\n').map((line) => {
    const fenceMatch = line.match(/^ {0,3}(`{3,}|~{3,})/)
    if (fenceMatch) {
      const marker = fenceMatch[1][0] as '`' | '~'
      if (!fence) {
        fence = { marker, length: fenceMatch[1].length }
      } else if (
        marker === fence.marker &&
        fenceMatch[1].length >= fence.length &&
        /^ {0,3}(?:`{3,}|~{3,})[ \t]*$/.test(line)
      ) {
        fence = null
      }
      return line
    }

    if (!fence) {
      return line.replace(/^( {0,3})(#{1,6})(?!#)(\S.*)$/, '$1$2 $3')
    }
    return line
  }).join('\n')
}

function parseMarkdownHeadings(markdown: string): Array<{ level: number; title: string; line: number }> {
  const headings: Array<{ level: number; title: string; line: number }> = []
  const lines = markdown.split(/\r?\n/)
  let fence: { marker: '`' | '~'; length: number } | null = null

  lines.forEach((line, index) => {
    const fenceMatch = line.match(/^ {0,3}(`{3,}|~{3,})/)
    if (fenceMatch) {
      const marker = fenceMatch[1][0] as '`' | '~'
      if (!fence) {
        fence = { marker, length: fenceMatch[1].length }
      } else if (
        marker === fence.marker &&
        fenceMatch[1].length >= fence.length &&
        /^ {0,3}(?:`{3,}|~{3,})[ \t]*$/.test(line)
      ) {
        fence = null
      }
      return
    }

    if (fence) return

    const match = line.match(/^(?: {0,3})(#{1,6})(?!#)(?:[ \t]+(.*?))?[ \t]*#*[ \t]*$/)
    if (!match) return

    const title = (match[2] ?? '').trim()
    if (!title) return

    headings.push({ level: match[1].length, title, line: index })
  })

  return headings
}

const pastedImageTypes = new Set(['image/gif', 'image/jpeg', 'image/png', 'image/webp'])

function getPastedImage(event: ClipboardEvent | React.ClipboardEvent): File | null {
  return Array.from(event.clipboardData?.files ?? [])
    .find((file) => pastedImageTypes.has(file.type)) ?? null
}

export default function MarkdownEditor({
  value,
  savedValue,
  onChange,
  findRequest,
  findQuery,
  findInputRef,
  findMatchCount,
  onFindQueryChange,
  onFindNext,
  documentPath,
  external,
  imageBaseUrl,
  autoFocus = false,
  onAutoFocus
}: {
  value: string
  savedValue?: string
  onChange: (markdown: string) => void
  findRequest: {
    query: string
    direction: 'previous' | 'next'
    focusEditor: boolean
    advance: boolean
    sequence: number
  } | null
  findQuery: string
  findInputRef: RefObject<HTMLInputElement | null> | null
  findMatchCount: number
  onFindQueryChange: (query: string) => void
  onFindNext: (direction: 'previous' | 'next') => void
  documentPath: string
  external: boolean
  imageBaseUrl: string
  autoFocus?: boolean
  onAutoFocus?: () => void
}) {
  const [contextMenu, setContextMenu] = useState<{
    x: number
    y: number
    inTable: boolean
    hasSelection: boolean
  } | null>(null)
  const [contextMenuError, setContextMenuError] = useState<string | null>(null)
  const [imageError, setImageError] = useState<string | null>(null)
  const [mermaidPickerOpen, setMermaidPickerOpen] = useState(false)
  const [selectedMermaidTemplateId, setSelectedMermaidTemplateId] = useState('flowchart-v2')
  const [rawMarkdownMode, setRawMarkdownMode] = useState(false)
  const [outlineOpen, setOutlineOpen] = useState(false)
  const [notesOpen, setNotesOpen] = useState(false)
  const [notes, setNotes] = useState<DocumentNote[]>([])
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null)
  const [noteColor, setNoteColor] = useState<NoteColor>('yellow')
  const [correctionMode, setCorrectionMode] = useState(() =>
    window.localStorage.getItem('markdown-studio-french-correction') === 'true'
  )
  const [frenchCorrections, setFrenchCorrections] = useState<FrenchCorrection[]>([])
  const [learningCursorPosition, setLearningCursorPosition] = useState(0)
  const [ignoredCorrections, setIgnoredCorrections] = useState<Set<string>>(new Set())
  const rawMarkdownEditorRef = useRef<HTMLTextAreaElement>(null)
  const documentOutline = useMemo(() => parseMarkdownHeadings(value), [value])
  const visibleFrenchCorrections = frenchCorrections.filter(
    (correction) => correctionMode && !ignoredCorrections.has(correction.id)
  )
  // L’éditeur garde ses options du premier rendu : le collage lit le document courant ici.
  const pasteTargetRef = useRef({ documentPath, external })
  pasteTargetRef.current = { documentPath, external }

  useEffect(() => {
    setIgnoredCorrections(new Set())
  }, [savedValue])

  async function savePastedImage(file: File) {
    const target = pasteTargetRef.current
    return window.workspace.savePastedImage(
      target.documentPath,
      target.external,
      file.type,
      new Uint8Array(await file.arrayBuffer())
    )
  }

  const extensions = useMemo(
    () => [
      StarterKit.configure({
        codeBlock: false,
        heading: { levels: [1, 2, 3, 4, 5, 6] },
        link: { markdownLinks: true }
      }),
      MarkdownCodeBlock,
      MarkdownColumns,
      MarkdownColumn,
      Table.configure({ resizable: true }),
      TableRow,
      TableHeader,
      TableCell,
      TaskList,
      MarkdownTaskItem.configure({ nested: true, HTMLAttributes: { class: 'task-item' } }),
      EmojiShortcodes,
      MarkdownImage.configure({ baseUrl: imageBaseUrl }),
      SearchHighlight,
      NoteHighlight,
      FrenchCorrectionHighlight,
      Markdown
    ],
    [imageBaseUrl]
  )

  const editor = useEditor({
    extensions,
    content: normalizeCodeFenceIndentation(convertEmojiShortcodes(value)),
    contentType: 'markdown',
    onSelectionUpdate: ({ editor: currentEditor }) => {
      setLearningCursorPosition(currentEditor.state.selection.from)
    },
    onUpdate: ({ editor: currentEditor }) => onChange(currentEditor.getMarkdown()),
    editorProps: {
      attributes: {
        class: 'tiptap-editor',
        spellcheck: 'true',
        'aria-label': 'Éditeur Markdown'
      },
      handleKeyDown: handleEditorTabKey,
      handleClick: (view, position) => {
        const id = view.state.doc.resolve(position).marks()
          .find((mark) => mark.type.name === 'noteHighlight')?.attrs.id as string | undefined
        if (id) {
          setActiveNoteId(id)
          setNotesOpen(true)
        }
        return false
      },
      handlePaste: (view, event) => {
        const file = getPastedImage(event)
        if (!file) return false
        void savePastedImage(file).then((image) => {
          const node = view.state.schema.nodes.image?.create({ src: image.relativePath, alt: image.name })
          if (node) view.dispatch(view.state.tr.replaceSelectionWith(node).scrollIntoView())
          setImageError(null)
        }).catch((reason: unknown) => {
          setImageError(reason instanceof Error ? reason.message : String(reason))
        })
        return true
      }
    }
  }, [extensions])

  useEffect(() => {
    if (!editor) return
    const refreshNotes = () => setNotes(collectNotes(editor))
    refreshNotes()
    editor.on('update', refreshNotes)
    return () => {
      editor.off('update', refreshNotes)
    }
  }, [editor])

  function annotateSelection() {
    const id = addNote(editor, noteColor)
    if (!id) return
    setNotes(collectNotes(editor))
    setActiveNoteId(id)
    setNotesOpen(true)
  }

  const notesPanel = notesOpen ? (
    <NotesPanel
      notes={notes}
      activeId={activeNoteId}
      onActivate={(id) => {
        setActiveNoteId(id)
        if (!rawMarkdownMode) selectNote(editor, id)
      }}
      onFocusNote={setActiveNoteId}
      onChange={(id, attrs) => {
        if (attrs.color) setNoteColor(attrs.color)
        updateNote(editor, id, attrs)
        setNotes(collectNotes(editor))
      }}
      onDelete={(id) => {
        removeNote(editor, id)
        setNotes(collectNotes(editor))
        setActiveNoteId((current) => current === id ? null : current)
      }}
    />
  ) : null

  useEffect(() => {
    if (!correctionMode) {
      setFrenchCorrections([])
      return
    }

    const timeoutId = window.setTimeout(() => {
      const cursorOffset = rawMarkdownMode || !editor
        ? learningCursorPosition
        : getFrenchLearningCursorOffset(editor, value, learningCursorPosition)
      const learningWindow = getFrenchLearningWindow(value, cursorOffset)
      const corrections = analyzeFrenchText(learningWindow.text).map((correction) => {
        const from = learningWindow.offset + correction.from
        return {
          ...correction,
          id: `${from}-${correction.original}-${correction.replacement}-${correction.category}`,
          from,
          to: learningWindow.offset + correction.to
        }
      })
      setFrenchCorrections(corrections)
    }, FRENCH_CORRECTION_DEBOUNCE_MS)

    return () => window.clearTimeout(timeoutId)
  }, [correctionMode, editor, learningCursorPosition, rawMarkdownMode, value])

  useEffect(() => {
    if (!editor || !autoFocus) return
    editor.commands.focus('end')
    onAutoFocus?.()
  }, [autoFocus, editor])

  useEffect(() => {
    if (rawMarkdownMode) {
      setLearningCursorPosition(rawMarkdownEditorRef.current?.selectionStart ?? 0)
      return
    }
    if (!editor) return
    setLearningCursorPosition(editor.state.selection.from)
  }, [editor, rawMarkdownMode])

  useEffect(() => {
    const parsedMarkdown = convertEmojiShortcodes(value)
    if (editor && !rawMarkdownMode && editor.getMarkdown() !== parsedMarkdown) {
      editor.commands.setContent(normalizeCodeFenceIndentation(parsedMarkdown), {
        contentType: 'markdown',
        emitUpdate: false
      })
    }
  }, [editor, rawMarkdownMode, value])

  useEffect(() => {
    if (!editor) return
    const query = findQuery.trim()
    if (searchHighlightPluginKey.getState(editor.state)?.query === query) return
    editor.view.dispatch(editor.state.tr.setMeta(searchHighlightPluginKey, query))
  }, [editor, findQuery])

  useEffect(() => {
    if (!editor) return
    editor.view.dispatch(
      editor.state.tr.setMeta(frenchCorrectionHighlightPluginKey, {
        corrections: rawMarkdownMode ? [] : visibleFrenchCorrections,
        position: editor.state.selection.from
      } satisfies FrenchCorrectionHighlightMeta)
    )
  }, [editor, rawMarkdownMode, visibleFrenchCorrections])

  useEffect(() => {
    if (!editor || !findRequest?.query) return

    const escapedQuery = findRequest.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const pattern = new RegExp(
      `(^|[^\\p{L}\\p{N}\\p{M}_])(${escapedQuery})(?=$|[^\\p{L}\\p{N}\\p{M}_])`,
      'giu'
    )

    if (rawMarkdownMode) {
      const textarea = rawMarkdownEditorRef.current
      if (!textarea) return
      const matches = Array.from(textarea.value.matchAll(pattern), (match) => {
        const from = (match.index ?? 0) + match[1].length
        return { from, to: from + match[2].length }
      })
      if (matches.length === 0) return
      const currentPosition = findRequest.direction === 'next'
        ? textarea.selectionEnd
        : textarea.selectionStart
      const match = findRequest.direction === 'next'
        ? matches.find((item) => findRequest.advance
          ? item.from > currentPosition
          : item.from >= currentPosition) ?? matches[0]
        : [...matches].reverse().find((item) => item.to <= currentPosition) ?? matches.at(-1)
      if (!match) return
      textarea.setSelectionRange(match.from, match.from)
      if (findRequest.focusEditor) textarea.focus()
      return
    }

    const matches: Array<{ from: number; to: number }> = []
    const { doc } = editor.state
    doc.descendants((node, position) => {
      if (!node.isText || !node.text) return
      for (const match of node.text.matchAll(pattern)) {
        const from = position + (match.index ?? 0) + match[1].length
        const to = from + match[2].length
        const previousCharacter = from > 0 ? doc.textBetween(from - 1, from) : ''
        const nextCharacter = to < doc.content.size ? doc.textBetween(to, to + 1) : ''
        if (/[\p{L}\p{N}\p{M}_]/u.test(previousCharacter) ||
          /[\p{L}\p{N}\p{M}_]/u.test(nextCharacter)) continue
        matches.push({ from, to })
      }
    })
    if (matches.length === 0) return
    const selection = editor.state.selection
    const selectedMatch = findRequest.direction === 'next'
      ? matches.find((item) => findRequest.advance
        ? item.from > selection.from
        : item.from >= selection.to) ?? matches[0]
      : [...matches].reverse().find((item) => item.to <= selection.from) ?? matches.at(-1)
    if (!selectedMatch) return
    const navigation = editor.chain()
      .setTextSelection(selectedMatch.from)
      .scrollIntoView()
    if (findRequest.focusEditor) navigation.focus()
    navigation.run()
  }, [editor, findRequest?.sequence])

  useEffect(() => {
    if (!contextMenu && !mermaidPickerOpen) return
    const dismiss = (event: PointerEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest('.editor-context-menu')) {
        setContextMenu(null)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setContextMenu(null)
        setMermaidPickerOpen(false)
      }
    }
    window.addEventListener('pointerdown', dismiss)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', dismiss)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [contextMenu, mermaidPickerOpen])

  if (!editor) return <div className="editor-loading">Préparation de l’éditeur…</div>

  function jumpToHeading(index: number) {
    if (rawMarkdownMode) {
      const textarea = rawMarkdownEditorRef.current
      if (!textarea) return
      const targetHeading = documentOutline[index]
      const targetLine = targetHeading ? targetHeading.line : 0
      const lines = textarea.value.split(/\r?\n/)
      let offset = 0
      for (let lineIndex = 0; lineIndex < targetLine; lineIndex += 1) {
        offset += lines[lineIndex].length + 1
      }
      textarea.focus()
      textarea.setSelectionRange(offset, offset)
      textarea.scrollTop = Math.max(0, (targetLine - 1) * 20)
      return
    }

    if (!editor) return
    const positions: number[] = []
    editor.state.doc.descendants((node, position) => {
      if (node.type.name === 'heading') positions.push(position)
    })
    const targetPosition = positions[index]
    if (targetPosition === undefined) return

    editor.chain().focus().setTextSelection(targetPosition).scrollIntoView().run()
  }

  const outlineControl = documentOutline.length > 0 && (
    <div className="document-outline-control">
      <button
        type="button"
        className={`document-outline-toggle ${outlineOpen ? 'active' : ''}`}
        aria-expanded={outlineOpen}
        title="Afficher ou masquer le plan du document"
        onClick={() => setOutlineOpen((open) => !open)}
      >
        Plan <span className="document-outline-count" aria-hidden="true">{documentOutline.length}</span>
      </button>
      {outlineOpen && (
        <nav className="document-outline-popover" aria-label="Plan du document">
          <div className="document-outline-header">
            <span>Plan du document</span>
            <button type="button" aria-label="Fermer le plan" onClick={() => setOutlineOpen(false)}>×</button>
          </div>
          <ul className="document-outline-list">
            {documentOutline.map((heading, index) => (
              <li key={`${heading.level}-${heading.line}-${heading.title}`} className={`outline-level-${heading.level}`}>
                <button
                  type="button"
                  className="document-outline-link"
                  onClick={() => {
                    jumpToHeading(index)
                    setOutlineOpen(false)
                  }}
                >
                  {heading.title}
                </button>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </div>
  )

  function showContextMenu(event: React.MouseEvent<HTMLDivElement>) {
    event.preventDefault()
    const position = editor.view.posAtCoords({ left: event.clientX, top: event.clientY })
    const clickedPosition = position?.pos
    const clickedResolvedPosition =
      clickedPosition === undefined ? null : editor.state.doc.resolve(clickedPosition)
    let clickedTablePosition: number | null = null
    if (clickedResolvedPosition) {
      for (let depth = clickedResolvedPosition.depth; depth > 0; depth -= 1) {
        if (clickedResolvedPosition.node(depth).type.name === 'table') {
          clickedTablePosition = clickedResolvedPosition.before(depth)
          break
        }
      }
    }

    const { selection } = editor.state
    const selectionTablePositions = [selection.$from, selection.$to].map(($position) => {
      for (let depth = $position.depth; depth > 0; depth -= 1) {
        if ($position.node(depth).type.name === 'table') return $position.before(depth)
      }
      return null
    })
    const selectionIsInClickedTable =
      clickedTablePosition !== null &&
      selectionTablePositions[0] === clickedTablePosition &&
      selectionTablePositions[1] === clickedTablePosition

    if (clickedPosition !== undefined && (selection.empty || (clickedTablePosition !== null && !selectionIsInClickedTable))) {
      editor.commands.setTextSelection(clickedPosition)
    }
    const inTable = clickedTablePosition !== null
    const hasSelection = !editor.state.selection.empty
    setContextMenuError(null)
    setContextMenu({
      x: Math.max(8, Math.min(event.clientX, window.innerWidth - 280)),
      y: Math.max(8, Math.min(event.clientY, window.innerHeight - (inTable ? 520 : 245))),
      inTable,
      hasSelection
    })
  }

  async function copySelection(cut = false) {
    try {
      const { selection } = editor.state
      const selectedText = selection.content().content.textBetween(
        0,
        selection.content().content.size,
        '\n\n'
      )
      await navigator.clipboard.writeText(selectedText)
      if (cut) editor.chain().focus().deleteSelection().run()
      setContextMenuError(null)
      setContextMenu(null)
    } catch (reason) {
      setContextMenuError(
        `Impossible de ${cut ? 'couper' : 'copier'} la sélection : ${reason instanceof Error ? reason.message : String(reason)
        }`
      )
    }
  }

  async function pasteFromClipboard() {
    try {
      const text = await navigator.clipboard.readText()
      if (text) {
        editor.view.focus()
        editor.view.pasteText(text)
      }
      setContextMenuError(null)
      setContextMenu(null)
    } catch (reason) {
      setContextMenuError(
        `Impossible de lire le presse-papiers : ${reason instanceof Error ? reason.message : String(reason)
        }`
      )
    }
  }

  function runTableAction(action: () => boolean) {
    action()
    setContextMenu(null)
  }

  function insertMermaidDiagram() {
    const template = mermaidTemplates.find(({ id }) => id === selectedMermaidTemplateId)
    if (!template) return
    editor
      .chain()
      .focus()
      .insertContent({
        type: 'codeBlock',
        attrs: { language: 'mermaid' },
        content: [{ type: 'text', text: template.code }]
      })
      .run()
    setContextMenu(null)
    setMermaidPickerOpen(false)
  }

  function insertKanban() {
    editor
      .chain()
      .focus()
      .insertContent({
        type: 'codeBlock',
        attrs: { language: 'kanban' },
        content: [{ type: 'text', text: KANBAN_TEMPLATE }]
      })
      .run()
    setContextMenu(null)
  }

  function insertColumns() {
    editor.chain().focus().insertContent({
      type: 'markdownColumns',
      content: [
        { type: 'markdownColumn', content: [{ type: 'paragraph' }] },
        { type: 'markdownColumn', content: [{ type: 'paragraph' }] }
      ]
    }).run()
    setContextMenu(null)
  }

  async function insertImageFromFile() {
    try {
      const image = await window.workspace.selectImage(documentPath, external)
      if (!image) return
      editor.chain().focus().setImage({ src: image.relativePath, alt: image.name }).run()
      setImageError(null)
    } catch (reason) {
      setImageError(reason instanceof Error ? reason.message : String(reason))
    }
  }

  function toggleCorrectionMode() {
    const nextMode = !correctionMode
    setCorrectionMode(nextMode)
    window.localStorage.setItem('markdown-studio-french-correction', String(nextMode))
    if (nextMode) setIgnoredCorrections(new Set())
  }

  function applyFrenchCorrection(correction: FrenchCorrection) {
    if (value.slice(correction.from, correction.to) !== correction.original) return
    onChange(
      value.slice(0, correction.from) +
      correction.replacement +
      value.slice(correction.to)
    )
  }

  function ignoreFrenchCorrection(correction: FrenchCorrection) {
    setIgnoredCorrections((current) => {
      const next = new Set(current)
      next.add(correction.id)
      return next
    })
  }

  function toggleMarkdownMode() {
    if (!rawMarkdownMode) {
      setRawMarkdownMode(true)
      return
    }

    const markdown = normalizeAtxHeadingSpacing(value)
    if (markdown !== value) onChange(markdown)
    editor.commands.setContent(normalizeCodeFenceIndentation(convertEmojiShortcodes(markdown)), {
      contentType: 'markdown',
      emitUpdate: false
    })
    setRawMarkdownMode(false)
  }

  const frenchCorrectionPanel = correctionMode ? (
    <aside className="french-correction-panel" aria-label="Corrections françaises">
      <div className="french-correction-header">
        <div>
          <strong>Mode apprentissage</strong>
          <span>Analyse locale autour du curseur · 20 lignes max.</span>
        </div>
        <span className="french-correction-count" aria-live="polite">
          {visibleFrenchCorrections.length}
        </span>
      </div>
      {visibleFrenchCorrections.length === 0 ? (
        <p className="french-correction-empty">
          Aucune correction simple détectée pour le moment.
        </p>
      ) : (
        <div className="french-correction-list">
          {visibleFrenchCorrections.slice(0, 30).map((correction) => (
            <article className="french-correction-card" key={correction.id}>
              <span className={`french-correction-category category-${correction.category}`}>
                {correction.category}
              </span>
              <p className="french-correction-change">
                <del>{correction.original || '(espace manquant)'}</del>
                <span aria-hidden="true">→</span>
                <strong>{correction.replacement || '(supprimer)'}</strong>
              </p>
              <p className="french-correction-explanation">{correction.explanation}</p>
              <div className="french-correction-actions">
                <button type="button" className="primary" onClick={() => applyFrenchCorrection(correction)}>
                  Corriger
                </button>
                <button type="button" onClick={() => ignoreFrenchCorrection(correction)}>
                  Plus tard
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </aside>
  ) : null

  return (
    <div className="wysiwyg-editor">
      <div className="format-toolbar" role="toolbar" aria-label="Mise en forme">
        {!rawMarkdownMode && (
          <>
            <button type="button" title="Titre" onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}>H1</button>
            <button type="button" title="Sous-titre" onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}>H2</button>
            <span className="toolbar-separator" />
            <button type="button" title="Gras" className={editor.isActive('bold') ? 'active' : ''} onClick={() => editor.chain().focus().toggleBold().run()}><strong>G</strong></button>
            <button type="button" title="Italique" className={editor.isActive('italic') ? 'active' : ''} onClick={() => editor.chain().focus().toggleItalic().run()}><em>I</em></button>
            <button type="button" title="Barré" className={editor.isActive('strike') ? 'active' : ''} onClick={() => editor.chain().focus().toggleStrike().run()}><s>S</s></button>
            <span className="toolbar-separator" />
            <button type="button" title="Liste à puces" onClick={() => editor.chain().focus().toggleBulletList().run()}>• Liste</button>
            <button type="button" title="Liste numérotée" onClick={() => editor.chain().focus().toggleOrderedList().run()}>1. Liste</button>
            <button type="button" title="Citation" onClick={() => editor.chain().focus().toggleBlockquote().run()}>Citation</button>
            <button type="button" title="Bloc de code" onClick={() => editor.chain().focus().toggleCodeBlock().run()}>&lt;/&gt;</button>
            <button type="button" title="Séparateur" onClick={() => editor.chain().focus().setHorizontalRule().run()}>—</button>
            <button type="button" title="Insérer une image" onClick={() => void insertImageFromFile()}>Image</button>
            <button type="button" title="Insérer deux colonnes de texte" onClick={insertColumns}>Colonnes</button>
            <button type="button" title="Insérer un tableau Kanban" onClick={insertKanban}>Kanban</button>
            <span className="toolbar-separator" />
            <button
              type="button"
              className={`note-add-button note-${noteColor}`}
              title="Surligner la sélection et ajouter un commentaire"
              onMouseDown={(event) => event.preventDefault()}
              onClick={annotateSelection}
            >
              Annoter
            </button>
          </>
        )}
        <button
          type="button"
          className={`correction-mode-toggle ${correctionMode ? 'active' : ''}`}
          title="Activer ou désactiver les indications d’orthographe et de grammaire"
          aria-pressed={correctionMode}
          onClick={toggleCorrectionMode}
        >
          Apprentissage
        </button>
        <button
          type="button"
          className={`mode-toggle ${rawMarkdownMode ? 'active' : ''}`}
          title={rawMarkdownMode ? 'Revenir à l’édition visuelle' : 'Éditer le Markdown brut'}
          aria-pressed={rawMarkdownMode}
          onClick={toggleMarkdownMode}
        >
          {rawMarkdownMode ? 'Mode visuel' : 'Markdown brut'}
        </button>
        {!rawMarkdownMode && (
          <button
            type="button"
            className={`notes-toggle ${notesOpen ? 'active' : ''}`}
            title="Afficher ou masquer le panneau de notes"
            aria-pressed={notesOpen}
            onClick={() => setNotesOpen((current) => !current)}
          >
            Notes <span className="document-outline-count" aria-hidden="true">{notes.length}</span>
          </button>
        )}
        {outlineControl}
        <div className="page-find-toolbar" role="search" aria-label="Rechercher dans cette page">
          <input
            ref={findInputRef}
            type="search"
            value={findQuery}
            onChange={(event) => onFindQueryChange(event.target.value)}
            placeholder="Rechercher dans la page…"
            aria-label="Rechercher un mot dans cette page"
            autoComplete="off"
            spellCheck={false}
          />
          <button
            type="button"
            aria-label="Occurrence précédente"
            title="Occurrence précédente"
            disabled={findMatchCount === 0}
            onClick={() => onFindNext('previous')}
          >↑</button>
          <button
            type="button"
            aria-label="Occurrence suivante"
            title="Occurrence suivante"
            disabled={findMatchCount === 0}
            onClick={() => onFindNext('next')}
          >↓</button>
          {findQuery.trim() && (
            <span className="page-find-count" aria-live="polite">
              {findMatchCount}
            </span>
          )}
        </div>
      </div>
      {imageError && <div className="image-error" role="alert">{imageError}</div>}
      <div className={`writing-surface ${rawMarkdownMode ? 'raw-markdown-surface' : ''}`}>
        {rawMarkdownMode ? (
          <div className={`raw-writing-layout ${correctionMode ? 'with-corrections' : ''}`}>
            <div className="raw-writing-editor">
              <textarea
                ref={rawMarkdownEditorRef}
                className="raw-markdown-editor"
                aria-label="Markdown brut"
                spellCheck={false}
                value={value}
                onChange={(event) => {
                  setLearningCursorPosition(event.currentTarget.selectionStart)
                  onChange(event.target.value)
                }}
                onSelect={(event) => setLearningCursorPosition(event.currentTarget.selectionStart)}
                onPaste={(event) => {
                  const file = getPastedImage(event)
                  if (!file) return
                  event.preventDefault()
                  const textarea = event.currentTarget
                  const { selectionStart, selectionEnd } = textarea
                  void savePastedImage(file).then((image) => {
                    const markdown = `![${image.name}](${image.relativePath})`
                    onChange(textarea.value.slice(0, selectionStart) + markdown + textarea.value.slice(selectionEnd))
                    setImageError(null)
                  }).catch((reason: unknown) => {
                    setImageError(reason instanceof Error ? reason.message : String(reason))
                  })
                }}
              />
            </div>
            {frenchCorrectionPanel}
            <pre className="raw-markdown-print">{value}</pre>
          </div>
        ) : (
          <div className={`writing-correction-layout ${correctionMode || notesOpen ? 'with-corrections' : ''}`}>
            <div className="visual-editor-surface" onContextMenu={showContextMenu}>
              <div className="visual-editor-main">
                <EditorContent editor={editor} />
              </div>
              {contextMenu && (
                <div
                  className="editor-context-menu"
                  role="menu"
                  style={{ left: contextMenu.x, top: contextMenu.y }}
                >
                  {contextMenu.inTable && (
                    <div className="context-menu-group">
                      <div className="context-menu-heading">Tableau</div>
                      <button type="button" role="menuitem" onMouseDown={(event) => event.preventDefault()} onClick={() => runTableAction(() => editor.chain().focus().addRowBefore().run())}>
                        Ajouter une ligne au-dessus
                      </button>
                      <button type="button" role="menuitem" onMouseDown={(event) => event.preventDefault()} onClick={() => runTableAction(() => editor.chain().focus().addRowAfter().run())}>
                        Ajouter une ligne en dessous
                      </button>
                      <button type="button" role="menuitem" onMouseDown={(event) => event.preventDefault()} onClick={() => runTableAction(() => editor.chain().focus().deleteRow().run())}>
                        Retirer la ligne
                      </button>
                      <div className="context-menu-divider" />
                      <button type="button" role="menuitem" onMouseDown={(event) => event.preventDefault()} onClick={() => runTableAction(() => editor.chain().focus().addColumnBefore().run())}>
                        Ajouter une colonne à gauche
                      </button>
                      <button type="button" role="menuitem" onMouseDown={(event) => event.preventDefault()} onClick={() => runTableAction(() => editor.chain().focus().addColumnAfter().run())}>
                        Ajouter une colonne à droite
                      </button>
                      <button type="button" role="menuitem" onMouseDown={(event) => event.preventDefault()} onClick={() => runTableAction(() => editor.chain().focus().deleteColumn().run())}>
                        Retirer la colonne
                      </button>
                      <button type="button" role="menuitem" onMouseDown={(event) => event.preventDefault()} onClick={() => runTableAction(() => editor.chain().focus().deleteTable().run())}>
                        Supprimer le tableau
                      </button>
                    </div>
                  )}
                  <div className="context-menu-group">
                    <div className="context-menu-heading">Presse-papiers</div>
                    <button
                      type="button"
                      role="menuitem"
                      disabled={!contextMenu.hasSelection}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => void copySelection()}
                    >
                      Copier
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      disabled={!contextMenu.hasSelection}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => void copySelection(true)}
                    >
                      Couper
                    </button>
                    <button type="button" role="menuitem" onMouseDown={(event) => event.preventDefault()} onClick={() => void pasteFromClipboard()}>
                      Coller
                    </button>
                  </div>
                  <div className="context-menu-divider" />
                  <div className="context-menu-group">
                    <div className="context-menu-heading">Insertion</div>
                    <button type="button" role="menuitem" onMouseDown={(event) => event.preventDefault()} onClick={() => runTableAction(() => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run())}>
                      Insérer un tableau
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={insertColumns}
                    >
                      Insérer deux colonnes de texte
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => {
                        setSelectedMermaidTemplateId('flowchart-v2')
                        setContextMenu(null)
                        setMermaidPickerOpen(true)
                      }}
                    >
                      <span className="context-menu-icon">◇</span>
                      Insérer un modèle Mermaid…
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => {
                        setContextMenu(null)
                        void insertImageFromFile()
                      }}
                    >
                      Insérer une image…
                    </button>
                  </div>
                  {contextMenuError && <div className="context-menu-error" role="alert">{contextMenuError}</div>}
                </div>
              )}
              {mermaidPickerOpen && (
                <div className="mermaid-picker-backdrop">
                  <section
                    className="mermaid-picker"
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="mermaid-picker-title"
                  >
                    <div className="mermaid-picker-header">
                      <div>
                        <h2 id="mermaid-picker-title">Insérer un diagramme Mermaid</h2>
                        <p>Choisis un type de diagramme pour insérer son exemple modifiable.</p>
                      </div>
                      <button
                        type="button"
                        className="mermaid-picker-close"
                        aria-label="Fermer"
                        onClick={() => setMermaidPickerOpen(false)}
                      >
                        ×
                      </button>
                    </div>
                    <label className="mermaid-template-label" htmlFor="mermaid-template">
                      Modèle
                    </label>
                    <select
                      id="mermaid-template"
                      className="mermaid-template-select"
                      value={selectedMermaidTemplateId}
                      onChange={(event) => setSelectedMermaidTemplateId(event.target.value)}
                    >
                      {Array.from(new Set(mermaidTemplates.map(({ category }) => category))).map((category) => (
                        <optgroup key={category} label={category}>
                          {mermaidTemplates
                            .filter((template) => template.category === category)
                            .map((template) => (
                              <option key={template.id} value={template.id}>{template.label}</option>
                            ))}
                        </optgroup>
                      ))}
                    </select>
                    <pre className="mermaid-template-preview">
                      {mermaidTemplates.find(({ id }) => id === selectedMermaidTemplateId)?.code}
                    </pre>
                    <div className="mermaid-picker-actions">
                      <button type="button" onClick={() => setMermaidPickerOpen(false)}>Annuler</button>
                      <button type="button" className="primary" onClick={insertMermaidDiagram}>
                        Insérer le modèle
                      </button>
                    </div>
                  </section>
                </div>
              )}
            </div>
            {(correctionMode || notesOpen) && (
              <div className="side-panels">
                {notesPanel}
                {frenchCorrectionPanel}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
