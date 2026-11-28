/**
 * Pure timing and pitch-comparison helpers for the Studio. No Web Audio here,
 * so everything is unit-testable.
 */

export interface Loop {
  start: number
  end: number
}

/** How the song timeline maps onto the AudioContext clock while playing. */
export interface PlayAnchor {
  /** AudioContext time when playback (re)started */
  ctxStart: number
  /** Song position (s) at that moment */
  songStart: number
  /** Native-looping region, if any (Web Audio loops loopStart..loopEnd) */
  loop: Loop | null
}

/**
 * Song position at AudioContext time `ctxTime`. Mirrors AudioBufferSourceNode
 * looping: once the playhead reaches loop.end it continues from loop.start.
 */
export function songTimeAt(ctxTime: number, a: PlayAnchor): number {
  const raw = a.songStart + (ctxTime - a.ctxStart)
  if (!a.loop || raw < a.loop.end) return raw
  const len = a.loop.end - a.loop.start
  if (len <= 0) return raw
  return a.loop.start + ((raw - a.loop.start) % len)
}

export const hzToMidi = (hz: number): number => 69 + 12 * Math.log2(hz / 440)

/** Signed difference in cents (positive = user is sharp). */
export const centsBetween = (userMidi: number, refMidi: number): number => (userMidi - refMidi) * 100

/**
 * Octave-independent comparison: shift the user's pitch by whole octaves so it
 * lands as close as possible to the reference. Returns the shifted pitch and
 * the octave shift applied (e.g. -1 = user sang an octave below the singer).
 */
export function foldToReference(userMidi: number, refMidi: number): { midi: number; octaves: number } {
  const octaves = Math.round((refMidi - userMidi) / 12)
  return { midi: userMidi + 12 * octaves, octaves: -octaves || 0 }
}

/** Reference pitch (MIDI) at song time t, or NaN where nobody sings. */
export function refAt(ref: Float32Array, hopSec: number, t: number): number {
  const i = Math.round(t / hopSec)
  return i >= 0 && i < ref.length ? ref[i]! : NaN
}

export type Guidance = 'higher' | 'lower' | 'on' | 'none'

/** What to tell the singer, given their deviation and the tolerance (cents). */
export function guidance(cents: number, toleranceCents: number): Guidance {
  if (!Number.isFinite(cents)) return 'none'
  if (Math.abs(cents) <= toleranceCents) return 'on'
  return cents < 0 ? 'higher' : 'lower'
}

/**
 * Vertical range (MIDI) for the scrolling graph: covers the reference notes in
 * view with padding, at least `minSpan` semitones, centred on the melody.
 */
export function viewRange(ref: Float32Array, from: number, to: number, minSpan = 14, pad = 3): { lo: number; hi: number } | null {
  let lo = Infinity
  let hi = -Infinity
  const a = Math.max(0, Math.floor(from))
  const b = Math.min(ref.length, Math.ceil(to))
  for (let i = a; i < b; i++) {
    const m = ref[i]!
    if (Number.isFinite(m)) {
      if (m < lo) lo = m
      if (m > hi) hi = m
    }
  }
  if (!Number.isFinite(lo)) return null
  lo -= pad
  hi += pad
  if (hi - lo < minSpan) {
    const mid = (lo + hi) / 2
    lo = mid - minSpan / 2
    hi = mid + minSpan / 2
  }
  return { lo, hi }
}
