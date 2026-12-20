import type { SpeechTimings, SpokenWord } from '../t3/readAloud'
import type { SpeechAudio } from './speaker'

/** How long a read reply's audio is kept on the phone. */
export const KEEP_MS = 60 * 60 * 1000
/** At most this many replies are kept, so a busy hour cannot fill the phone. */
export const MAX_ENTRIES = 30

export interface CachedSpeech {
  key: string
  /** When it was saved (ms since epoch). */
  at: number
  audio: Blob
  /** Word timings, empty when the server did not give them all. */
  words: SpokenWord[]
  duration?: number
}

/** Where the audio is kept: IndexedDB on the phone, memory when IndexedDB is not there. */
export interface SpeechStore {
  get(key: string): Promise<CachedSpeech | undefined>
  put(entry: CachedSpeech): Promise<void>
  all(): Promise<{ key: string; at: number }[]>
  remove(keys: string[]): Promise<void>
}

export class MemoryStore implements SpeechStore {
  private entries = new Map<string, CachedSpeech>()
  async get(key: string) { return this.entries.get(key) }
  async put(entry: CachedSpeech) { this.entries.set(entry.key, entry) }
  async all() { return [...this.entries.values()].map(({ key, at }) => ({ key, at })) }
  async remove(keys: string[]) { for (const key of keys) this.entries.delete(key) }
}

const DB = 't3-g2-speech'
const STORE = 'speech'

function request<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
}

export class IdbStore implements SpeechStore {
  private db: Promise<IDBDatabase>

  constructor(factory: IDBFactory) {
    const open = factory.open(DB, 1)
    open.onupgradeneeded = () => open.result.createObjectStore(STORE, { keyPath: 'key' })
    this.db = request(open)
  }

  private async store(mode: IDBTransactionMode) {
    return (await this.db).transaction(STORE, mode).objectStore(STORE)
  }

  async get(key: string) { return request<CachedSpeech | undefined>((await this.store('readonly')).get(key)) }
  async put(entry: CachedSpeech) { await request((await this.store('readwrite')).put(entry)) }
  async all() {
    const rows = await request<CachedSpeech[]>((await this.store('readonly')).getAll())
    return rows.map(({ key, at }) => ({ key, at }))
  }
  async remove(keys: string[]) {
    const store = await this.store('readwrite')
    await Promise.all(keys.map(key => request(store.delete(key))))
  }
}

/** Everything that changes the sound: the same text in another voice or speed is another entry. */
export function speechKey(parts: { origin: string; provider: string; model: string; voice: string; speed: number; text: string }): string {
  return JSON.stringify([parts.origin, parts.provider, parts.model, parts.voice, parts.speed, parts.text])
}

/** Fetches a finished speech's audio again from its URL. Null when the server no longer has it. */
export type AudioFetch = (url: string) => Promise<Blob | null>

/**
 * Keeps the audio of replies already read, for an hour, so reading one again plays the copy on the
 * phone and asks the server for nothing. A reply is saved once it has played to the end.
 */
export class SpeechCache {
  constructor(private store: SpeechStore, private now: () => number = Date.now) {}

  /** The kept speech for `key`, ready to play, or null. */
  async lookup(key: string, rate: number): Promise<SpeechAudio | null> {
    try {
      const entry = await this.store.get(key)
      if (!entry) return null
      if (this.now() - entry.at > KEEP_MS) {
        await this.store.remove([key])
        return null
      }
      const url = URL.createObjectURL(entry.audio)
      const words = entry.words
      const timings = async (after: number): Promise<SpeechTimings> => ({ words: words.slice(after), done: true, durationSeconds: entry.duration })
      return { url, rate, timings, release: () => URL.revokeObjectURL(url) }
    } catch {
      return null
    }
  }

  /** Saves a speech that played to the end. Fails quietly: a missed save only means a new request later. */
  async save(key: string, url: string, fetchAudio: AudioFetch, words: SpokenWord[], duration?: number): Promise<boolean> {
    try {
      const audio = await fetchAudio(url)
      if (!audio || !audio.size) return false
      await this.store.put({ key, at: this.now(), audio, words, duration })
      await this.prune()
      return true
    } catch {
      return false
    }
  }

  /** Removes what is over an hour old, then the oldest past MAX_ENTRIES. */
  async prune(): Promise<void> {
    try {
      const rows = (await this.store.all()).sort((a, b) => b.at - a.at)
      const now = this.now()
      const old = rows.filter((row, i) => now - row.at > KEEP_MS || i >= MAX_ENTRIES).map(row => row.key)
      if (old.length) await this.store.remove(old)
    } catch {
      // Nothing to do: the next save tries again.
    }
  }
}

function openStore(): SpeechStore {
  try {
    if (typeof indexedDB !== 'undefined') return new IdbStore(indexedDB)
  } catch {
    // Some web views refuse IndexedDB: keep the audio in memory instead.
  }
  return new MemoryStore()
}

let shared: SpeechCache | null = null

/** One cache for the app, opened on first use. Old entries are removed as it opens. */
export function speechCache(): SpeechCache {
  if (!shared) {
    shared = new SpeechCache(openStore())
    void shared.prune()
  }
  return shared
}
