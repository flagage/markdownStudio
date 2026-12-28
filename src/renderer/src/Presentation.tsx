import { useEffect, useMemo, useRef, useState } from 'react'
import { Marked, type Tokens } from 'marked'
import { markedColumnsExtension } from '../../shared/columnsMarkdown'
import { splitSlides } from '../../shared/presentation'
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

function SlideContent({ markdown }: { markdown: string }) {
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
  const slides = useMemo(() => {
    const result = splitSlides(markdown)
    return result.length > 0 ? result : ['*Document vide*']
  }, [markdown])
  const [index, setIndex] = useState(0)
  const rootRef = useRef<HTMLDivElement>(null)
  const current = Math.min(index, slides.length - 1)

  useEffect(() => {
    const root = rootRef.current
    root?.focus()
    void root?.requestFullscreen?.().catch(() => undefined)
    return () => {
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined)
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
      else if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(event.key)) {
        event.preventDefault()
        setIndex((value) => Math.min(slides.length - 1, value + 1))
      } else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(event.key)) {
        event.preventDefault()
        setIndex((value) => Math.max(0, value - 1))
      } else if (event.key === 'Home') setIndex(0)
      else if (event.key === 'End') setIndex(slides.length - 1)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [slides.length, onClose])

  return (
    <div className="presentation" ref={rootRef} tabIndex={-1} role="dialog" aria-label="Mode présentation">
      <div className="presentation-slide markdown-preview">
        <SlideContent key={current} markdown={slides[current]} />
      </div>
      <div className="presentation-controls">
        <button type="button" onClick={() => setIndex(Math.max(0, current - 1))} disabled={current === 0} aria-label="Diapositive précédente">‹</button>
        <span>{current + 1} / {slides.length}</span>
        <button type="button" onClick={() => setIndex(Math.min(slides.length - 1, current + 1))} disabled={current === slides.length - 1} aria-label="Diapositive suivante">›</button>
        <button type="button" onClick={onClose} aria-label="Quitter la présentation">Quitter</button>
      </div>
    </div>
  )
}
