import { useEffect, useMemo, useRef } from 'react'
import { Marked, type Tokens } from 'marked'
import { markedColumnsExtension } from '../../shared/columnsMarkdown'
import { stripFrontMatter } from '../../shared/presentation'
import { isMermaidKanban, mermaidKanbanToMarkdown } from '../../shared/kanbanMarkdown'
import KanbanBoard from './KanbanBoard'
import MermaidDiagram from './MermaidDiagram'

function sanitizeHtml(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  doc.querySelectorAll('script, iframe, object, embed, style, link, meta, form').forEach((node) => node.remove())
  doc.body.querySelectorAll('*').forEach((element) => {
    for (const { name, value } of Array.from(element.attributes)) {
      if (name.startsWith('on') || (['href', 'src', 'xlink:href'].includes(name) && /^\s*javascript:/i.test(value))) {
        element.removeAttribute(name)
      }
    }
  })
  return doc.body.innerHTML
}

function PresentationContent({ markdown }: { markdown: string }) {
  const parts = useMemo((): Array<{ mermaid: string } | { kanban: string } | { html: string }> => {
    const diagrams: string[] = []
    const kanbanBoards: string[] = []
    const marked = new Marked(markedColumnsExtension, {
      gfm: true,
      renderer: {
        code(token: Tokens.Code) {
          const language = token.lang?.trim().toLowerCase()
          if (language === 'kanban') {
            const index = kanbanBoards.length
            kanbanBoards.push(String(token.text))
            return `<div class="presentation-kanban-placeholder" data-kanban-index="${index}"></div>`
          }
          if (language === 'mermaid') {
            const kanban = isMermaidKanban(String(token.text))
              ? mermaidKanbanToMarkdown(String(token.text))
              : null
            if (kanban !== null) {
              const index = kanbanBoards.length
              kanbanBoards.push(kanban)
              return `<div class="presentation-kanban-placeholder" data-kanban-index="${index}"></div>`
            }
            const index = diagrams.length
            diagrams.push(String(token.text))
            return `<div class="presentation-mermaid-placeholder" data-mermaid-index="${index}"></div>`
          }
          return false
        }
      }
    })
    const html = marked.parse(markdown) as string
    const placeholderPattern =
      /<div class="presentation-(mermaid|kanban)-placeholder" data-(?:mermaid|kanban)-index="(\d+)"><\/div>/g
    const result: Array<{ mermaid: string } | { kanban: string } | { html: string }> = []
    let cursor = 0
    for (const match of html.matchAll(placeholderPattern)) {
      const before = html.slice(cursor, match.index)
      if (before.trim()) result.push({ html: sanitizeHtml(before) })
      if (match[1] === 'kanban') {
        const board = kanbanBoards[Number(match[2])]
        if (board !== undefined) result.push({ kanban: board })
      } else {
        const diagram = diagrams[Number(match[2])]
        if (diagram !== undefined) result.push({ mermaid: diagram })
      }
      cursor = (match.index ?? 0) + match[0].length
    }
    const after = html.slice(cursor)
    if (after.trim()) result.push({ html: sanitizeHtml(after) })
    return result
  }, [markdown])

  return (
    <>
      {parts.map((part, index) => 'mermaid' in part
        ? <MermaidDiagram key={index} chart={part.mermaid} />
        : 'kanban' in part
          ? <KanbanBoard key={index} source={part.kanban} onChange={() => undefined} readOnly />
        : <div key={index} dangerouslySetInnerHTML={{ __html: part.html }} />)}
    </>
  )
}

export default function Presentation({ markdown, onClose }: { markdown: string; onClose: () => void }) {
  const content = stripFrontMatter(markdown)
  const rootRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const root = rootRef.current
    contentRef.current?.focus()
    void root?.requestFullscreen?.().catch((reason) => console.error('Impossible de passer en plein écran :', reason))
    return () => {
      if (document.fullscreenElement === root) {
        void document.exitFullscreen().catch((reason) => console.error('Impossible de quitter le plein écran :', reason))
      }
    }
  }, [])

  useEffect(() => {
    const onFullscreenChange = () => {
      if (!document.fullscreenElement) onClose()
    }
    document.addEventListener('fullscreenchange', onFullscreenChange)
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange)
  }, [onClose])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  return (
    <div className="presentation" ref={rootRef} tabIndex={-1} role="dialog" aria-label="Mode présentation">
      <div className="presentation-content markdown-preview" ref={contentRef} tabIndex={0}>
        <PresentationContent markdown={content.trim() ? content : '*Document vide*'} />
      </div>
      <div className="presentation-controls">
        <button type="button" onClick={onClose} aria-label="Quitter la présentation">Quitter</button>
      </div>
    </div>
  )
}
