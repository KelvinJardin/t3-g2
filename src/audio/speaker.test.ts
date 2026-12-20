import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Speaker } from './speaker'

/** A stand-in for the phone's <audio>: play and pause fire the events a web view would. */
class FakeAudio extends EventTarget {
  src = ''
  preload = ''
  playbackRate = 1
  currentTime = 0
  paused = true
  ended = false
  async play() { this.paused = false; this.dispatchEvent(new Event('playing')) }
  pause() { if (!this.paused) { this.paused = true; this.dispatchEvent(new Event('pause')) } }
  removeAttribute() { this.src = '' }
  load() {}
}

beforeEach(() => { vi.stubGlobal('Audio', FakeAudio) })
afterEach(() => { vi.unstubAllGlobals() })

const source = async () => ({ url: 'http://t3/speech.mp3', rate: 1 })

describe('Speaker pause', () => {
  it('a tap pauses the reading, the next tap resumes it', async () => {
    const s = new Speaker()
    await s.speak('reply', 'hello there', source)
    expect(s.state).toBe('playing')
    await s.togglePause()
    expect(s.state).toBe('paused')
    expect(s.paused).toBe(true)
    expect(s.busy).toBe(true)
    await s.togglePause()
    expect(s.state).toBe('playing')
  })

  it('paused while the voice is being made: it starts paused', async () => {
    const s = new Speaker()
    let release!: () => void
    const slow = () => new Promise<{ url: string; rate: number }>(resolve => { release = () => resolve({ url: 'http://t3/a.mp3', rate: 1 }) })
    const reading = s.speak('reply', 'hello', slow)
    await Promise.resolve()
    s.pause()
    expect(s.paused).toBe(true)
    release()
    await reading
    expect(s.state).toBe('paused')
    await s.resume()
    expect(s.state).toBe('playing')
  })

  it('a pause from the headphones is seen, and stop still ends it', async () => {
    const s = new Speaker()
    await s.speak('reply', 'hello', source)
    ;(s as unknown as { audio: FakeAudio }).audio.pause()
    expect(s.state).toBe('paused')
    s.stop()
    expect(s.state).toBe('idle')
    expect(s.lastEnd).toBe('stopped')
  })
})

describe('Speaker and kept audio', () => {
  it('played to the end: hands back the word timings so the audio can be kept', async () => {
    const s = new Speaker()
    const onEnded = vi.fn()
    const timings = async () => ({ words: [{ start: 0, end: 5, startSeconds: 0, endSeconds: 0.4 }], done: true })
    await s.speak('reply', 'hello', async () => ({ url: 'http://t3/a.mp3', rate: 1, timings, onEnded }))
    await new Promise(resolve => setTimeout(resolve, 0))
    const audio = (s as unknown as { audio: FakeAudio }).audio
    audio.ended = true
    audio.dispatchEvent(new Event('ended'))
    expect(onEnded).toHaveBeenCalledWith([{ start: 0, end: 5, startSeconds: 0, endSeconds: 0.4 }], undefined)
    expect(s.state).toBe('idle')
    expect(s.lastEnd).toBe('ended')
  })

  it('a kept copy (blob URL) plays like the stream, and is freed when stopped', async () => {
    const s = new Speaker()
    const release = vi.fn()
    await s.speak('reply', 'hello', async () => ({ url: 'blob:kept', rate: 1, release }))
    expect(s.state).toBe('playing')
    s.stop()
    expect(release).toHaveBeenCalledOnce()
  })

  it('stopped before the end: nothing is kept', async () => {
    const s = new Speaker()
    const onEnded = vi.fn()
    await s.speak('reply', 'hello', async () => ({ url: 'http://t3/a.mp3', rate: 1, onEnded }))
    s.stop()
    expect(onEnded).not.toHaveBeenCalled()
  })
})
