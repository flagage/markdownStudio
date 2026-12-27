import { useEffect, useMemo, useRef, useState } from 'react'
import { marked, type Token, type TokensList } from 'marked'
import { markedColumnsExtension } from '../../shared/columnsMarkdown'
import { splitSlides } from '../../shared/presentation'
import MermaidDiagram from './MermaidDiagram'

marked.use(markedColumnsExtension)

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
  const parts = useMemo((): Array<{ mermaid: string } | { html: string }> => {
    const tokens = marked.lexer(markdown)
    return tokens.map((token: Token) => {
      if (token.type === 'code' && token.lang?.trim().toLowerCase() === 'mermaid') {
        return { mermaid: String(token.text) }
      }
      return { html: sanitizeHtml(marked.parser(Object.assign([token], { links: tokens.links }) as TokensList)) }
    })
  }, [markdown])

  return (
    <>
      {parts.map((part, index) => 'mermaid' in part
        ? <MermaidDiagram key={index} chart={part.mermaid} />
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
