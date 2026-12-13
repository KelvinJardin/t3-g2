import { describe, expect, it } from 'vitest'
import { offsetAt } from '../audio/speaker'
import { followTop, lineMap } from './follow'

describe('lineMap', () => {
  it('finds the shown line of each spoken word, across rejoined lines', () => {
    const shown = ['The tests pass on every', 'platform now and CI is', 'green.']
    const spoken = 'The tests pass on every platform now and CI is green.'
    const lineOf = lineMap(spoken, shown)
    expect(lineOf(0)).toBe(0)
    expect(lineOf(spoken.indexOf('platform'))).toBe(1)
    expect(lineOf(spoken.indexOf('green'))).toBe(2)
  })

  it('jumps over code that is not read, and stays put on words that are not shown', () => {
    const shown = ['Run it:', 'const a = 1', 'const b = 2', 'const c = 3', 'Then see link text here']
    const spoken = 'Run it:\n\n(code skipped)\n\nThen see link text here'
    const lineOf = lineMap(spoken, shown)
    expect(lineOf(spoken.indexOf('(code'))).toBe(0)
    expect(lineOf(spoken.indexOf('Then'))).toBe(4)
  })
})

describe('followTop', () => {
  it('keeps the view still while the voice reads down it, then moves on a screen', () => {
    expect(followTop(12, 10, 8, 40)).toBe(10)
    expect(followTop(15, 10, 8, 40)).toBe(10)
    expect(followTop(16, 10, 8, 40)).toBe(15)
  })

  it('brings back a line that is off screen, and clamps at both ends', () => {
    expect(followTop(3, 10, 8, 40)).toBe(2)
    expect(followTop(0, 10, 8, 40)).toBe(0)
    expect(followTop(39, 30, 8, 40)).toBe(32)
  })
})

describe('offsetAt', () => {
  it('gives the last word that has started', () => {
    const words = [0, 6, 12].map((start, i) => ({ start, end: start + 5, startSeconds: i, endSeconds: i + 0.9 }))
    expect(offsetAt(words, -1)).toBeNull()
    expect(offsetAt(words, 1.5)).toBe(6)
    expect(offsetAt(words, 9)).toBe(12)
  })
})
