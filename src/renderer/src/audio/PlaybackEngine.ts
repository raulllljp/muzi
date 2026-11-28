import { mediaUrl } from '@shared/ipc'

export type PlaybackStatus = 'idle' | 'loading' | 'ready' | 'playing' | 'error'
/** Which audio to play: the imported file, or a stem from analysis. */
export type PlaybackTrack = 'original' | 'vocals' | 'instrumental'

const TRACK_MEDIA = { original: 'audio', vocals: 'vocals', instrumental: 'instrumental' } as const

export interface PlaybackSnapshot {
  songId: string | null
  track: PlaybackTrack
  status: PlaybackStatus
  durationSec: number
  volume: number
  error: string | null
}

/**
 * Song playback on the Web Audio clock.
 *
 * Why not an <audio> element: the Studio (Phase 4) must line up playback,
 * microphone input and the pitch graph to within a few milliseconds. Web Audio
 * gives one sample-accurate clock (AudioContext.currentTime) shared by playback
 * and the microphone, so we build on it from the start.
 *
 * The whole song is decoded into memory (≈40 MB per stereo minute at 48 kHz),
 * which makes seeking instant and keeps timing exact.
 *
 * React reads coarse state via subscribe/getSnapshot (useSyncExternalStore).
 * The current position is read on demand with getPosition(), e.g. once per
 * animation frame, and never goes through React state.
 */
export class PlaybackEngine {
  private ctx: AudioContext | null = null
  private gain: GainNode | null = null
  private buffer: AudioBuffer | null = null
  private source: AudioBufferSourceNode | null = null
  /** ctx.currentTime when the current source started */
  private startedAt = 0
  /** song position (s) at that moment, or the paused position */
  private offset = 0
  private loadToken = 0
  private playToken = 0
  private starting = false
  private listeners = new Set<() => void>()
  private snapshot: PlaybackSnapshot = { songId: null, track: 'original', status: 'idle', durationSec: 0, volume: 0.9, error: null }

  // -- store interface --------------------------------------------------------
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  getSnapshot = (): PlaybackSnapshot => this.snapshot

  private update(patch: Partial<PlaybackSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch }
    for (const fn of this.listeners) fn()
  }

  // -- audio graph ------------------------------------------------------------
  private context(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' })
      this.gain = this.ctx.createGain()
      this.gain.gain.value = this.snapshot.volume
      this.gain.connect(this.ctx.destination)
    }
    return this.ctx
  }

  get audioBuffer(): AudioBuffer | null {
    return this.buffer
  }

  /**
   * Loads (fetches + decodes) a song's track. Switching track on the same song
   * keeps the position and resumes if it was playing. Superseded loads are discarded.
   */
  async load(songId: string, track: PlaybackTrack = 'original'): Promise<void> {
    const same = this.snapshot.songId === songId
    if (same && this.snapshot.track === track && this.buffer) return
    const resumeAt = same ? this.getPosition() : 0
    const wasPlaying = same && this.snapshot.status === 'playing'
    const token = ++this.loadToken
    this.stopSource()
    this.buffer = null
    this.offset = resumeAt
    this.update({ songId, track, status: 'loading', durationSec: same ? this.snapshot.durationSec : 0, error: null })
    try {
      const res = await fetch(mediaUrl(songId, TRACK_MEDIA[track]))
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.arrayBuffer()
      const buffer = await this.context().decodeAudioData(data)
      if (token !== this.loadToken) return
      this.buffer = buffer
      this.offset = Math.min(resumeAt, buffer.duration)
      this.update({ status: 'ready', durationSec: buffer.duration })
      this.notifyPositionJump()
      if (wasPlaying) void this.play()
    } catch (err) {
      if (token !== this.loadToken) return
      console.error('Playback load failed', err)
      this.update({ status: 'error', error: 'This file could not be decoded for playback.' })
    }
  }

  /** Safe to call repeatedly; pause/seek cancel a start still waiting for the audio device. */
  async play(): Promise<void> {
    if (!this.buffer || this.snapshot.status === 'playing' || this.starting) return
    const ctx = this.context()
    const token = ++this.playToken
    if (ctx.state !== 'running') {
      this.starting = true
      try {
        await ctx.resume()
      } finally {
        this.starting = false
      }
      // Re-read: the status may have changed while we awaited the device
      if (token !== this.playToken || !this.buffer || this.getSnapshot().status === ('playing' as PlaybackStatus)) return
    }
    if (this.offset >= this.buffer.duration - 0.01) this.offset = 0
    this.startSource(this.offset)
    this.update({ status: 'playing' })
  }

  pause(): void {
    this.playToken++
    if (this.snapshot.status !== 'playing') return
    this.offset = this.getPosition()
    this.stopSource()
    this.update({ status: 'ready' })
  }

  toggle(): void {
    if (this.snapshot.status === 'playing' || this.starting) this.pause()
    else void this.play()
  }

  seek(seconds: number): void {
    if (!this.buffer) return
    this.playToken++
    const t = Math.min(Math.max(0, seconds), this.buffer.duration)
    if (this.snapshot.status === 'playing') {
      this.stopSource()
      this.startSource(t)
    } else {
      this.offset = t
    }
    this.notifyPositionJump()
  }

  restart(): void {
    this.seek(0)
  }

  setVolume(v: number): void {
    const volume = Math.min(Math.max(0, v), 1)
    if (this.gain && this.ctx) this.gain.gain.setTargetAtTime(volume, this.ctx.currentTime, 0.015)
    this.update({ volume })
  }

  /** Current song position in seconds (cheap; call every frame if needed). */
  getPosition(): number {
    if (!this.buffer) return 0
    if (this.snapshot.status !== 'playing' || !this.ctx) return this.offset
    return Math.min(this.offset + (this.ctx.currentTime - this.startedAt), this.buffer.duration)
  }

  /** Stops playback and releases the decoded song. */
  unload(): void {
    this.loadToken++
    this.stopSource()
    this.buffer = null
    this.offset = 0
    this.update({ songId: null, track: 'original', status: 'idle', durationSec: 0, error: null })
  }

  // -- internals ----------------------------------------------------------------
  private startSource(at: number): void {
    this.stopSource() // never leave an older source running untracked
    const ctx = this.context()
    const src = ctx.createBufferSource()
    src.buffer = this.buffer
    src.connect(this.gain!)
    src.onended = () => {
      // Fires for both natural end and stop(); only react to the natural end
      if (this.source !== src) return
      this.source = null
      this.offset = this.buffer?.duration ?? 0
      this.update({ status: 'ready' })
    }
    this.offset = at
    this.startedAt = ctx.currentTime
    src.start(0, at)
    this.source = src
  }

  private stopSource(): void {
    const src = this.source
    this.source = null
    if (src) {
      src.onended = null
      try {
        src.stop()
      } catch {
        /* already stopped */
      }
      src.disconnect()
    }
  }

  private positionListeners = new Set<() => void>()
  /** Notifies views that the position jumped (seek), e.g. to redraw while paused. */
  onPositionJump(fn: () => void): () => void {
    this.positionListeners.add(fn)
    return () => this.positionListeners.delete(fn)
  }
  private notifyPositionJump(): void {
    for (const fn of this.positionListeners) fn()
  }
}

/** The app-wide player. */
export const playback = new PlaybackEngine()

// Dev only: a hot-reloaded copy of this file must not leave the old player running
import.meta.hot?.dispose(() => playback.unload())
