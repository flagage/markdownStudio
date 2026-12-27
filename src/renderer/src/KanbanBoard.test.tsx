// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import KanbanBoard from './KanbanBoard'

describe('KanbanBoard', () => {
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
