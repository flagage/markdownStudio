// @vitest-environment jsdom

import { Editor } from '@tiptap/core'
import CodeBlock from '@tiptap/extension-code-block'
import StarterKit from '@tiptap/starter-kit'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('./MermaidDiagram', () => ({ default: () => null }))

import { handleEditorTabKey } from './MarkdownEditor'

describe('handleEditorTabKey', () => {
  let editor: Editor | undefined

  afterEach(() => {
    editor?.destroy()
    editor = undefined
  })

  it('inserts a tab in a Mermaid code block instead of moving focus', () => {
    editor = new Editor({
      element: document.createElement('div'),
      extensions: [StarterKit.configure({ codeBlock: false }), CodeBlock],
      content: {
        type: 'doc',
        content: [{
          type: 'codeBlock',
          attrs: { language: 'mermaid' },
          content: [{ type: 'text', text: 'flowchart LR' }]
        }]
      }
    })
    const event = new KeyboardEvent('keydown', { key: 'Tab', cancelable: true })

    expect(handleEditorTabKey(editor.view, event)).toBe(true)
    expect(event.defaultPrevented).toBe(true)
    expect(editor.state.doc.firstChild?.textContent).toBe('\tflowchart LR')
  })

  it('inserts a tab in regular Markdown instead of moving focus', () => {
    editor = new Editor({
      element: document.createElement('div'),
      extensions: [StarterKit.configure({ codeBlock: false }), CodeBlock],
      content: '<p>ordinary text</p>'
    })
    const event = new KeyboardEvent('keydown', { key: 'Tab', cancelable: true })

    expect(handleEditorTabKey(editor.view, event)).toBe(true)
    expect(event.defaultPrevented).toBe(true)
    expect(editor.state.doc.firstChild?.textContent).toBe('\tordinary text')
  })
})
