/**
 * Following the voice on the glasses: which shown line holds the word being spoken.
 *
 * The spoken text is not the shown text (code is skipped, links read as "link", lines rejoined), so
 * the two are lined up word by word: each spoken word is looked for a little ahead of the last match.
 * A word with no match (like "link") stays on the line of the word before it.
 */

const norm = (word: string) => word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

/** How far ahead a single word is looked for, and how far a pair of words (after skipped code). */
const NEAR = 40
const FAR = 4000

export type LineOf = (offset: number) => number

export function lineMap(spoken: string, lines: readonly string[]): LineOf {
  const shown: Array<{ word: string; line: number }> = []
  lines.forEach((text, line) => {
    for (const w of text.split(/\s+/)) { const word = norm(w); if (word) shown.push({ word, line }) }
  })
  const starts: number[] = []
  const lineOf: number[] = []
  const spokenWords: Array<{ word: string; start: number }> = []
  for (const m of spoken.matchAll(/\S+/g)) spokenWords.push({ word: norm(m[0]), start: m.index ?? 0 })

  let at = 0 // the next shown word to match
  let line = 0
  const find = (i: number, reach: number, pair: boolean) => {
    const { word } = spokenWords[i]
    const after = spokenWords[i + 1]?.word
    for (let j = at; j < Math.min(shown.length, at + reach); j++) {
      if (shown[j].word !== word) continue
      if (pair && after && shown[j + 1]?.word !== after) continue
      return j
    }
    return -1
  }
  spokenWords.forEach((w, i) => {
    if (w.word) {
      let j = find(i, NEAR, false)
      if (j < 0) j = find(i, FAR, true)
      if (j >= 0) { line = shown[j].line; at = j + 1 }
    }
    starts.push(w.start)
    lineOf.push(line)
  })
  return offset => {
    let lo = 0
    let hi = starts.length - 1
    let found = 0
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      if (starts[mid] <= offset) { found = mid; lo = mid + 1 } else hi = mid - 1
    }
    return lineOf[found] ?? 0
  }
}

/**
 * The first shown line while the voice is on `line`. The view stays put while the voice reads down it,
 * and only when the voice reaches the second-to-last row (or is off screen) does it move on a whole
 * screen at once, keeping the line before as context. Moving every line was too jumpy to read along.
 */
export function followTop(line: number, top: number, rows: number, total: number): number {
  const maxTop = Math.max(0, total - rows)
  const inView = line >= top && line < top + rows - 2
  return Math.max(0, Math.min(maxTop, inView ? top : line - 1))
}
