import { describe, expect, it } from 'vitest'
import { DEFAULT_PREFS, isQuiet, Notifier, parsePrefs, type NotifyPrefs } from './notify'
import type { SummaryThread } from './summary'
import { notifyEndpoint } from './widget'

const thread = (id: string, over: Partial<SummaryThread> = {}): SummaryThread => ({
  machineId: 'home', machineLabel: 'home', id, title: `Thread ${id}`, project: 'p', status: 'completed',
  needsInput: false, updatedAt: '2026-12-13T10:00:00.000Z', runStartedAt: null, pinIndex: 0, ...over,
})
const asking = (id: string, updatedAt = '2026-12-13T10:00:00.000Z', over: Partial<SummaryThread> = {}) => thread(id, { needsInput: true, updatedAt, ...over })
const ask = (n: Notifier, threads: SummaryThread[], text = 'Run npm test?') => n.update(threads, () => text, [])
const bound = (prefs: Partial<NotifyPrefs> = {}) => {
  const n = new Notifier()
  n.bind('phone', { ...DEFAULT_PREFS, ...prefs })
  return n
}

describe('Notifier', () => {
  it('sends nothing to a phone that never sent the widget key', () => {
    const n = new Notifier()
    ask(n, [asking('a')])
    expect(n.poll('stranger', [])).toBeNull()
  })

  it('sends each asking thread once, oldest first, by name only by default', () => {
    const n = bound()
    ask(n, [asking('b', '2026-12-13T10:05:00.000Z'), asking('a', undefined, { pinIndex: null }), thread('c')])
    const first = n.poll('phone', [])!
    expect(first).toMatchObject({ title: 'Needs you: Thread a', description: 'Waiting for your answer.' })
    expect(n.poll('phone', [])!.id).toBe(first.id) // not accepted yet: offered again
    const second = n.poll('phone', [first.id])!
    expect(second.title).toBe('Needs you: Thread b')
    expect(n.poll('phone', [first.id, second.id])).toBeNull()
  })

  it('says what is asked when the phone wants a summary', () => {
    const n = bound({ detail: 'summary' })
    ask(n, [asking('a')])
    expect(n.poll('phone', [])!.description).toBe('Run npm test?')
  })

  it('keeps one id while a thread keeps asking, and a new one when it asks again', () => {
    const n = bound()
    ask(n, [asking('a')])
    const id = n.poll('phone', [])!.id
    ask(n, [asking('a', '2026-12-13T10:01:00.000Z')])
    expect(n.poll('phone', [])!.id).toBe(id)
    ask(n, [thread('a')])
    expect(n.poll('phone', [id])).toBeNull()
    ask(n, [asking('a', '2026-12-13T11:00:00.000Z')])
    expect(n.poll('phone', [])!.id).not.toBe(id)
  })

  it('tells of a pinned thread that finished, with its reply as the summary', () => {
    const n = bound({ detail: 'summary' })
    ask(n, [thread('a', { status: 'running' }), thread('b', { status: 'running', pinIndex: null })])
    ask(n, [thread('a', { updatedAt: '2026-12-13T10:09:00.000Z' }), thread('b', { pinIndex: null })])
    expect(n.needSummary().map(e => e.threadId)).toEqual(['a', 'b'])
    n.setSummary(n.needSummary()[0].id, 'All   tests pass.')
    const notice = n.poll('phone', [])!
    expect(notice).toMatchObject({ title: 'Finished: Thread a', description: 'All tests pass.' })
    expect(n.poll('phone', [notice.id])).toBeNull() // b is not pinned
  })

  it('follows the finished and failed choices', () => {
    const n = bound({ finishedPinned: false, failed: 'all' })
    ask(n, [thread('a', { status: 'running' }), thread('b', { status: 'running', pinIndex: null })])
    ask(n, [thread('a'), thread('b', { status: 'failed' })])
    const notice = n.poll('phone', [])!
    expect(notice.title).toBe('Failed: Thread b')
    expect(n.poll('phone', [notice.id])).toBeNull()
  })

  it('does not count runs that ended before the bridge started', () => {
    const n = bound()
    ask(n, [thread('a')])
    expect(n.poll('phone', [])).toBeNull()
  })

  it('holds notices during quiet hours', () => {
    const n = bound({ quietFrom: '22:00', quietTo: '07:00', tz: 'UTC' })
    ask(n, [asking('a')])
    expect(n.poll('phone', [], Date.parse('2026-12-13T23:30:00Z'))).toBeNull()
    expect(n.poll('phone', [], Date.parse('2026-12-14T07:00:00Z'))).not.toBeNull()
  })

  it('shows a test notice once it is due, even with nothing else to say', () => {
    const n = bound()
    n.test(Date.now() + 60_000)
    expect(n.poll('phone', [])).toBeNull()
    const now = n.test(Date.now() - 1)
    expect(n.poll('phone', [])!.id).toBe(now.id)
    expect(n.poll('phone', [now.id])).toBeNull()
  })
})

describe('prefs', () => {
  it('reads what the phone sends, and falls back to defaults', () => {
    expect(parsePrefs('{"asking":false,"detail":"summary","budget":25,"tz":"Europe/London","quietFrom":"22:00","quietTo":"7am"}'))
      .toMatchObject({ asking: false, detail: 'summary', budget: 25, tz: 'Europe/London', quietFrom: '22:00', quietTo: '', finishedPinned: true })
    expect(parsePrefs('not json')).toBeNull()
    expect(parsePrefs('{"tz":"Nowhere/Else"}')!.tz).toBe('UTC')
  })

  it('knows quiet hours across midnight and within a day', () => {
    const at = (t: string) => Date.parse(`2026-12-13T${t}:00Z`)
    const night = { quietFrom: '22:00', quietTo: '07:00', tz: 'UTC' }
    expect(isQuiet(night, at('23:00'))).toBe(true)
    expect(isQuiet(night, at('06:59'))).toBe(true)
    expect(isQuiet(night, at('12:00'))).toBe(false)
    expect(isQuiet({ ...night, quietFrom: '12:00', quietTo: '13:00' }, at('12:30'))).toBe(true)
    expect(isQuiet({ ...night, quietFrom: '', quietTo: '' }, at('23:00'))).toBe(false)
  })
})

it('puts the notify endpoint next to the widget endpoint', () => {
  expect(notifyEndpoint('https://home.example.ts.net:8444/widget')).toBe('https://home.example.ts.net:8444/notify')
})
