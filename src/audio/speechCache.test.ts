import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { KEEP_MS, MAX_BYTES, MAX_ENTRIES, MemoryStore, SpeechCache, speechKey } from './speechCache'

const words = [{ start: 0, end: 5, startSeconds: 0, endSeconds: 0.4 }, { start: 6, end: 11, startSeconds: 0.5, endSeconds: 0.9 }]
const mp3 = async () => new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/mpeg' })
const key = (text: string, speed = 1) => speechKey({ origin: 'https://t3', provider: 'local', model: 'm', voice: 'v', speed, text })

beforeEach(() => {
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:kept', revokeObjectURL: vi.fn() }))
})
afterEach(() => { vi.unstubAllGlobals() })

describe('SpeechCache', () => {
  it('a reply read to the end plays from the phone the next time, with its word timings', async () => {
    let now = 1000
    const cache = new SpeechCache(new MemoryStore(), () => now)
    expect(await cache.lookup(key('hello world'), 1)).toBeNull()
    expect(await cache.save(key('hello world'), 'https://t3/a.mp3', mp3, words, 0.9)).toBe(true)
    now += 60_000
    const kept = await cache.lookup(key('hello world'), 1.25)
    expect(kept?.url).toBe('blob:kept')
    expect(kept?.rate).toBe(1.25)
    expect(await kept!.timings!(1)).toEqual({ words: words.slice(1), done: true, durationSeconds: 0.9 })
  })

  it('another voice speed is another entry', async () => {
    const cache = new SpeechCache(new MemoryStore())
    await cache.save(key('hi'), 'u', mp3, [])
    expect(await cache.lookup(key('hi', 1.5), 1)).toBeNull()
  })

  it('removes audio over an hour old', async () => {
    let now = 0
    const store = new MemoryStore()
    const cache = new SpeechCache(store, () => now)
    await cache.save(key('old'), 'u', mp3, [])
    now = KEEP_MS + 1
    expect(await cache.lookup(key('old'), 1)).toBeNull()
    expect(await store.all()).toEqual([])
  })

  it('keeps only the newest MAX_ENTRIES', async () => {
    let now = 0
    const store = new MemoryStore()
    const cache = new SpeechCache(store, () => now)
    for (let i = 0; i <= MAX_ENTRIES; i++) { now = i; await cache.save(key(`r${i}`), 'u', mp3, []) }
    expect((await store.all()).length).toBe(MAX_ENTRIES)
    expect(await cache.lookup(key('r0'), 1)).toBeNull()
  })

  it('keeps at most MAX_BYTES of audio in all, newest first', async () => {
    let now = 0
    const store = new MemoryStore()
    const cache = new SpeechCache(store, () => now)
    const big = async () => new Blob([new Uint8Array(20 * 1024 * 1024)])
    for (let i = 0; i < 3; i++) { now = i; await cache.save(key(`b${i}`), 'u', big, []) }
    const rows = await store.all()
    expect(rows.map(r => r.key)).toEqual([key('b1'), key('b2')])
    expect(rows.reduce((n, r) => n + r.size, 0)).toBeLessThanOrEqual(MAX_BYTES)
    expect(await cache.save(key('huge'), 'u', async () => new Blob([new Uint8Array(MAX_BYTES + 1)]), [])).toBe(false)
  })

  it('saves nothing when the server no longer has the audio', async () => {
    const store = new MemoryStore()
    const cache = new SpeechCache(store)
    expect(await cache.save(key('gone'), 'u', async () => null, [])).toBe(false)
    expect(await cache.save(key('fail'), 'u', async () => { throw new Error('net') }, [])).toBe(false)
    expect(await store.all()).toEqual([])
  })
})
