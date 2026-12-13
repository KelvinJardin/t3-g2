import { describe, expect, it } from 'vitest'
import { Notifier } from './notify'
import type { SummaryThread } from './summary'
import { notifyEndpoint } from './widget'

const thread = (id: string, over: Partial<SummaryThread> = {}): SummaryThread => ({
  machineId: 'home', machineLabel: 'home', id, title: `Thread ${id}`, project: 'p', status: 'completed',
  needsInput: false, updatedAt: '2026-12-13T10:00:00.000Z', runStartedAt: null, pinIndex: 0, ...over,
})
const asking = (id: string, updatedAt = '2026-12-13T10:00:00.000Z') => thread(id, { needsInput: true, updatedAt })

describe('Notifier', () => {
  it('sends nothing to a phone that never sent the widget key', () => {
    const n = new Notifier()
    n.update([asking('a')], () => 'Run npm test?', false)
    expect(n.poll('stranger', [])).toBeNull()
  })

  it('sends each asking thread once, oldest first, until the phone accepts it', () => {
    const n = new Notifier()
    n.bind('phone')
    n.update([asking('b', '2026-12-13T10:05:00.000Z'), asking('a'), thread('c')], () => 'Run npm test?', false)
    const first = n.poll('phone', [])!
    expect(first).toMatchObject({ title: 'Needs you: Thread a', description: 'Run npm test?' })
    expect(n.poll('phone', [])!.id).toBe(first.id) // not accepted yet: offered again
    const second = n.poll('phone', [first.id])!
    expect(second.title).toBe('Needs you: Thread b')
    expect(n.poll('phone', [first.id, second.id])).toBeNull()
  })

  it('keeps one id while a thread keeps asking, and a new one when it asks again', () => {
    const n = new Notifier()
    n.bind('phone')
    n.update([asking('a')], () => '', false)
    const id = n.poll('phone', [])!.id
    n.update([asking('a', '2026-12-13T10:01:00.000Z')], () => '', false)
    expect(n.poll('phone', [])!.id).toBe(id)
    n.update([thread('a')], () => '', false)
    expect(n.poll('phone', [id])).toBeNull()
    n.update([asking('a', '2026-12-13T11:00:00.000Z')], () => '', false)
    expect(n.poll('phone', [])!.id).not.toBe(id)
  })

  it('drops the notice once the thread is answered', () => {
    const n = new Notifier()
    n.bind('phone')
    n.update([asking('a')], () => '', false)
    n.update([thread('a')], () => '', false)
    expect(n.poll('phone', [])).toBeNull()
  })
})

it('puts the notify endpoint next to the widget endpoint', () => {
  expect(notifyEndpoint('https://home.example.ts.net:8444/widget')).toBe('https://home.example.ts.net:8444/notify')
})

it('shows a test notice once it is due', () => {
  const n = new Notifier()
  n.bind('phone')
  n.test(Date.now() + 60_000)
  expect(n.poll('phone', [])).toBeNull()
  const now = n.test(Date.now() - 1)
  expect(n.poll('phone', [])!.id).toBe(now.id)
  expect(n.poll('phone', [now.id])).toBeNull()
})
