function stripFrontMatter(markdown: string): string {
  return markdown.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, '')
}

// Slides are separated by a "---" line; without any, each h1/h2 heading starts a slide.
export function splitSlides(markdown: string): string[] {
  const lines = stripFrontMatter(markdown).split(/\r?\n/)
  const hasSeparator = (() => {
    let fence: string | null = null
    return lines.some((line) => {
      const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1]
      if (marker) fence = fence === null ? marker[0] : line.trim().startsWith(fence) ? null : fence
      return fence === null && /^\s{0,3}-{3,}\s*$/.test(line)
    })
  })()

  const slides: string[][] = [[]]
  let fence: string | null = null
  for (const line of lines) {
    const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1]
    if (marker) fence = fence === null ? marker[0] : line.trim().startsWith(fence) ? null : fence
    if (fence === null && !marker) {
      if (hasSeparator ? /^\s{0,3}-{3,}\s*$/.test(line) : /^#{1,2}\s/.test(line) && slides[slides.length - 1].some((l) => l.trim())) {
        if (hasSeparator) {
          slides.push([])
          continue
        }
        slides.push([])
      }
    }
    slides[slides.length - 1].push(line)
  }
  return slides.map((slide) => slide.join('\n').trim()).filter(Boolean)
}
