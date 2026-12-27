// @vitest-environment jsdom
import { Editor } from '@tiptap/core'
import { Markdown } from '@tiptap/markdown'
import StarterKit from '@tiptap/starter-kit'
import { afterEach, describe, expect, it } from 'vitest'
import { collectNotes, NoteHighlight, removeNote, updateNote } from './noteHighlight'

describe('NoteHighlight', () => {
  let editor: Editor | undefined
  afterEach(() => editor?.destroy())

  function create(markdown: string) {
    editor = new Editor({
      element: document.createElement('div'),
      extensions: [StarterKit, NoteHighlight, Markdown],
      content: markdown,
      contentType: 'markdown'
    })
    return editor
  }

  it('round-trips highlights with formatting and special characters in comments', () => {
    const source = 'Un <mark data-note-id="a1" data-color="green" data-comment="Dit &quot;oui&quot; &amp; &lt;non&gt;&#10;ligne 2">texte **gras**</mark> fin'
    const instance = create(source)
    expect(collectNotes(instance)).toMatchObject([
      { id: 'a1', color: 'green', comment: 'Dit "oui" & <non>\nligne 2', text: 'texte gras' }
    ])
    expect(instance.getMarkdown().trim()).toBe(source)
  })

  it('updates and removes a note by id', () => {
    const instance = create('<mark data-note-id="a1" data-color="yellow">texte</mark>')
    updateNote(instance, 'a1', { comment: 'à revoir', color: 'blue' })
    expect(collectNotes(instance)).toMatchObject([{ comment: 'à revoir', color: 'blue' }])
    removeNote(instance, 'a1')
    expect(collectNotes(instance)).toEqual([])
    expect(instance.getMarkdown().trim()).toBe('texte')
  })
})
