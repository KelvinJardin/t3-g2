import type { Net } from '../net'
import type { ReadAloudProvider, ReadAloudSettings } from '../settings'
import { AuthError } from './http'
import type { Session } from './session'

/**
 * T3's read-aloud API (server 0.1.15 and later). Starting a synthesis returns a token; the audio is one
 * MP3 stream at SPEECH_AUDIO_PATH?token=…, so a plain <audio> element can play it with no headers.
 */
export const SPEECH_AUDIO_PATH = '/api/voice/synthesis/audio'
/** The server splits longer text itself, but refuses more than this in one request. */
export const MAX_SPEECH_TEXT = 32_000

export type SynthesisProvider = ReadAloudProvider

export interface SpeechModel {
  id: string
  name: string
  description?: string
  voices: string[]
  voiceNames?: Record<string, string>
  recommended?: boolean
  install?: { state: 'downloadable' | 'downloading' | 'verifying' | 'installed'; size: number }
  speedAppliedByProvider?: boolean
}

export interface SpeechCatalog {
  defaultModel: string
  apiKeyProvider: string | null
  speedAppliedByProvider: boolean
  /** Set when the provider cannot be used yet, like a missing API key. */
  error?: string
  models: SpeechModel[]
}

/** What to send, and how fast to play it. */
export interface SpeechChoice {
  model: string
  voice: string
  /** The speed the server is asked for. */
  speed: number
  /** The playback rate the player applies, for providers that ignore `speed`. */
  rate: number
}

const LABELS: Record<SynthesisProvider, string> = { local: 'Local model', xai: 'Grok TTS', openrouter: 'OpenRouter', elevenlabs: 'ElevenLabs' }

const REASONS: Record<string, (name: string) => string> = {
  'missing-key': name => `Add your ${name} API key in T3 Settings → Voice.`,
  'unreadable-key': () => 'Unlock the API key vault on the T3 machine.',
  'key-changed': name => `The ${name} API key changed. Read again.`,
  'rejected-key': name => `${name} rejected the API key.`,
  'rate-limit': name => `${name} reached a usage limit. Try later.`,
  'model-unavailable': name => `Pick an available ${name} voice model on the phone.`,
  'missing-model': () => 'Download a voice model in T3 Settings → Voice.',
  unavailable: name => `${name} could not make speech. Try later.`,
}

/** Turns the server's error body into one short line for the glasses. */
export function speechError(status: number, body: unknown, provider: SynthesisProvider): Error {
  if (status === 401) return new AuthError()
  const o = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  if (o._tag === 'EnvironmentScopeRequiredError' || status === 403) {
    return new Error('Reading aloud needs operate access. Pair again with it.')
  }
  if (o._tag === 'SpeechSynthesisError' && typeof o.reason === 'string' && REASONS[o.reason]) {
    return new Error(REASONS[o.reason](LABELS[provider]))
  }
  if (status === 404) return new Error('This T3 server cannot read aloud. Update it to 0.1.15 or later.')
  return new Error(`Read aloud failed (${status}).`)
}

async function call<T>(net: Net, session: Session, provider: SynthesisProvider, path: string, init: RequestInit = {}): Promise<T> {
  const response = await net.fetch(`${session.origin}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${session.accessToken}`, ...(init.body ? { 'content-type': 'application/json' } : {}) },
  })
  const body = await response.json().catch(() => null)
  if (!response.ok) throw speechError(response.status, body, provider)
  return body as T
}

export function readCatalog(net: Net, session: Session, provider: SynthesisProvider): Promise<SpeechCatalog> {
  return call<SpeechCatalog>(net, session, provider, `/api/voice/synthesis/${provider}/models`)
}

/** A spoken word: UTF-16 offsets in the request text, and seconds into its audio. */
export interface SpokenWord { start: number; end: number; startSeconds: number; endSeconds: number }
export interface SpeechTimings { words: SpokenWord[]; done: boolean; durationSeconds?: number }

/**
 * Word timings of a started speech after the first `after` words. The server answers once new words
 * exist or the speech is done; an expired token reads as done with no words.
 */
export function readTimings(net: Net, session: Session, token: string, after: number): Promise<SpeechTimings> {
  return call<SpeechTimings>(net, session, 'local', '/api/voice/synthesis/timings', { method: 'POST', body: JSON.stringify({ token, after }) })
}

/** Starts speech and returns the URL of its MP3 stream and its token. Resolves once the first audio exists. */
export async function startSpeech(net: Net, session: Session, provider: SynthesisProvider, text: string, choice: SpeechChoice): Promise<{ url: string; token: string }> {
  const payload = { text: text.slice(0, MAX_SPEECH_TEXT), model: choice.model, voice: choice.voice, speed: choice.speed, language: 'auto' }
  const { token } = await call<{ token: string }>(net, session, provider, `/api/voice/synthesis/${provider}/stream`, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
  return { url: `${session.origin}${SPEECH_AUDIO_PATH}?token=${encodeURIComponent(token)}`, token }
}

export const isInstalled = (model: SpeechModel) => !model.install || model.install.state === 'installed'

/**
 * The model, voice and speed to use. An empty or unknown model falls back to the server's default, or
 * for local models to the first one that is downloaded; an unknown voice falls back to the model's first.
 */
export function chooseSpeech(catalog: SpeechCatalog, settings: Pick<ReadAloudSettings, 'model' | 'voice' | 'speed'>): SpeechChoice {
  if (catalog.error) throw new Error(catalog.error.replace('Settings → Voice', 'T3 Settings → Voice'))
  const usable = catalog.models.filter(isInstalled)
  const model = usable.find(m => m.id === settings.model)
    ?? usable.find(m => m.id === catalog.defaultModel)
    ?? usable.find(m => m.recommended)
    ?? usable[0]
  if (!model) throw new Error(catalog.models.length ? 'Download a voice model in T3 Settings → Voice.' : 'This provider has no voices.')
  const voice = model.voices.includes(settings.voice) ? settings.voice : model.voices[0] ?? ''
  const byProvider = model.speedAppliedByProvider ?? catalog.speedAppliedByProvider
  return { model: model.id, voice, speed: settings.speed, rate: byProvider ? 1 : settings.speed }
}

const ENDS_SENTENCE = /[.!?:;,…]$/
/** Lines that stand alone when spoken: headings, list items, quotes, table rows, and "You:" lines. */
const HARD_LINE = /^(#{1,6}\s|[-*+·]\s|\d+[.)]\s|>|\||You:)/

function spokenLine(line: string): string {
  return line
    .replace(/^#{1,6}\s+/, '')
    .replace(/^>\s?/, '')
    .replace(/^(?:[-*+·]|\d+[.)])\s+/, '')
    .replace(/^\|\s*|\s*\|$/g, '')
    .replace(/\s*\|\s*/g, ', ')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(^|\W)[*_]([^*_\n]+)[*_](?=\W|$)/g, '$1$2')
    .replace(/~~(.+?)~~/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Markdown to words worth hearing: no code (unless asked), no pictures, links read by their text,
 * bare URLs as "link". A single line break is only wrapping, so it is read straight on; a blank line
 * starts a paragraph, and headings, list items and table rows each end in a pause.
 */
export function speechText(markdown: string, skipCode = true): string {
  const cleaned = markdown
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/```[^\n]*\n?([\s\S]*?)(```|$)/g, (_, code: string) => (skipCode ? '\n\n(code skipped)\n\n' : `\n\n${code.trim().split('\n').join('\n\n')}\n\n`))
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, 'link')
    .replace(/<[^>\n]+>/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
  const paragraphs: string[] = []
  let para = ''
  let prevHard = false
  const flush = () => { if (para) paragraphs.push(para); para = ''; prevHard = false }
  for (const raw of cleaned.split('\n')) {
    const line = raw.trim()
    if (!line) { flush(); continue }
    if (/^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$/.test(line)) continue
    const hard = HARD_LINE.test(line)
    const text = spokenLine(line)
    if (!text) continue
    if (!para) para = text
    else if (hard || prevHard) para = `${ENDS_SENTENCE.test(para) ? para : `${para}.`}\n${text}`
    else para = `${para} ${text}`
    prevHard = hard
  }
  flush()
  return paragraphs.join('\n\n')
}
