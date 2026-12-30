// @vitest-environment jsdom

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Presentation from './Presentation'

vi.mock('./MermaidDiagram', () => ({
  default: ({ chart }: { chart: string }) => <div data-testid="diagram">{chart}</div>
}))

vi.mock('./KanbanBoard', () => ({
  default: ({ source, readOnly }: { source: string; readOnly: boolean }) =>
    <div data-testid="kanban" data-read-only={readOnly}>{source}</div>
}))

describe('Presentation', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  })

  it('renders the complete document continuously and keeps separators and diagrams', () => {
    const markdown = [
      '---', 'title: Métadonnées', '---',
      '# Première partie', '', 'Texte initial', '', '---', '',
      '## Deuxième partie', '', '```', '---', '```', '',
      '```mermaid', 'graph TD', 'A --> B', '```', '',
      '```kanban', '## À faire', '- [ ] Tâche', '```'
    ].join('\n')

    act(() => root.render(<Presentation markdown={markdown} onClose={() => {}} />))

    expect(container.querySelector('h1')?.textContent).toBe('Première partie')
    expect(container.querySelector('h2')?.textContent).toBe('Deuxième partie')
    expect(container.querySelector('hr')).not.toBeNull()
    expect(container.querySelector('pre code')?.textContent).toContain('---')
    expect(container.textContent).not.toContain('Métadonnées')
    expect(container.querySelector('[data-testid="diagram"]')?.textContent).toContain('graph TD')
    expect(container.querySelector('[data-testid="kanban"]')?.getAttribute('data-read-only')).toBe('true')
    expect(container.querySelectorAll('.presentation-controls button')).toHaveLength(1)
  })

  it('allows normal keyboard scrolling and closes on Escape or the exit button', () => {
    const onClose = vi.fn()
    act(() => root.render(<Presentation markdown={'# Un\n\n## Deux'} onClose={onClose} />))

    expect(document.activeElement).toBe(container.querySelector('.presentation-content'))
    const key = new KeyboardEvent('keydown', { key: 'ArrowDown', cancelable: true })
    window.dispatchEvent(key)
    expect(key.defaultPrevented).toBe(false)
    expect(onClose).not.toHaveBeenCalled()

    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))
    expect(onClose).toHaveBeenCalledTimes(1)
    act(() => container.querySelector<HTMLButtonElement>('[aria-label="Quitter la présentation"]')!.click())
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('closes when fullscreen is exited', () => {
    const onClose = vi.fn()
    act(() => root.render(<Presentation markdown="" onClose={onClose} />))
    expect(container.textContent).toContain('Document vide')
    act(() => document.dispatchEvent(new Event('fullscreenchange')))
    expect(onClose).toHaveBeenCalledOnce()
  })
})
