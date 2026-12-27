import { describe, expect, it } from 'vitest'
import { splitSlides } from './presentation'

describe('splitSlides', () => {
  it('splits on --- separators and ignores front matter', () => {
    expect(splitSlides('---\ntitle: x\n---\n# A\n\n---\n\n# B\ntext')).toEqual(['# A', '# B\ntext'])
  })

  it('does not split on separators inside code fences', () => {
    expect(splitSlides('# A\n```\n---\n```\n---\n# B')).toEqual(['# A\n```\n---\n```', '# B'])
  })

  it('falls back to h1/h2 headings', () => {
    expect(splitSlides('# A\ntext\n## B\n### C\n# D')).toEqual(['# A\ntext', '## B\n### C', '# D'])
  })
})
