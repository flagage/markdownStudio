// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import KanbanBoard from './KanbanBoard'

describe('KanbanBoard', () => {
  it('uses a different tone class for each column', () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)

    act(() => root.render(
      <KanbanBoard source={'## A\n- [ ] Une\n\n## B\n- [ ] Deux\n\n## C\n- [ ] Trois'} onChange={() => {}} />
    ))

    const columns = container.querySelectorAll('.kanban-column')
    expect(columns[0].classList.contains('kanban-column-tone-0')).toBe(true)
    expect(columns[1].classList.contains('kanban-column-tone-1')).toBe(true)
    expect(columns[2].classList.contains('kanban-column-tone-2')).toBe(true)

    act(() => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  })

  it('writes checkbox changes back as Markdown', () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    const onChange = vi.fn()

    act(() => root.render(<KanbanBoard source={'## A\n- [ ] Tâche @Fred'} onChange={onChange} />))
    expect(container.textContent).toContain('@Fred')
    act(() => container.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click())

    expect(onChange).toHaveBeenCalledWith('## A\n- [x] Tâche @Fred')
    act(() => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  })
})
