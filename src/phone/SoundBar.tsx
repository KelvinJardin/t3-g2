import { useSyncExternalStore } from 'react'
import { Button } from 'even-toolkit/web/button'
import { speaker } from '../audio/speaker'

/** Re-renders when the speaker starts, stops, or is turned on. */
export function useSpeaker() {
  useSyncExternalStore(listener => speaker.onChange(listener), () => `${speaker.state}|${speaker.paused}|${speaker.ready}`)
  return speaker
}

/**
 * Always at the top of the phone page while read aloud is on. The phone only lets this page play sound
 * after a tap on its screen, so "Turn on sound" is that tap; Stop ends a reading started from the glasses.
 */
export function SoundBar() {
  const s = useSpeaker()
  if (s.busy) {
    return (
      <div className="mt-3 flex items-center justify-between gap-3 bg-surface px-4 py-2">
        <span className="text-[13px]">{s.paused ? `Paused${s.label ? `: ${s.label}` : ''}` : s.state === 'loading' ? 'Getting the voice…' : `Reading aloud${s.label ? `: ${s.label}` : ''}`}</span>
        <div className="flex gap-2">
          <Button size="sm" variant="secondary" onClick={() => void s.togglePause().catch(() => {})}>{s.paused ? 'Resume' : 'Pause'}</Button>
          <Button size="sm" variant="secondary" onClick={() => s.stop()}>Stop</Button>
        </div>
      </div>
    )
  }
  if (s.ready) return null
  return (
    <div className="mt-3 flex items-center justify-between gap-3 bg-surface px-4 py-2">
      <span className="text-[13px] text-text-dim">Read aloud needs one tap here each time the app starts.</span>
      <Button size="sm" variant="secondary" onClick={() => void s.unlock()}>Turn on sound</Button>
    </div>
  )
}
