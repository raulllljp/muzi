import { mediaUrl, recordingUrl, variantKey, variantUrl, type RecordingInfo, type SessionSettings } from '@shared/ipc'

export type ReplayMode = 'me' | 'music' | 'full'

export interface ReplaySnapshot {
  status: 'idle' | 'loading' | 'ready' | 'playing' | 'error'
  mode: ReplayMode
  /** False when the speed/key version used for this take is no longer cached */
  stemsAvailable: boolean
  error: string | null
}

/**
 * Plays a take's voice recording back, optionally with the music it was sung
 * to. Everything runs on the practice timeline (song time ÷ speed), so the
 * voice lines up with the music exactly as it did while singing.
 */
export class ReplayPlayer {
  private ctx: AudioContext | null = null
  private voice: AudioBuffer | null = null
  private stems: { vocals: AudioBuffer; music: AudioBuffer } | null = null
  private sources: AudioBufferSourceNode[] = []
  private anchor: { ctxStart: number; bufStart: number } | null = null
  private rate = 1
  private voiceStart = 0 // practice-timeline seconds where the recording begins
  private endTimer: ReturnType<typeof setTimeout> | null = null
  private listeners = new Set<() => void>()
  private snap: ReplaySnapshot = { status: 'idle', mode: 'full', stemsAvailable: true, error: null }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  getSnapshot = (): ReplaySnapshot => this.snap
  private update(p: Partial<ReplaySnapshot>): void {
    this.snap = { ...this.snap, ...p }
    for (const fn of this.listeners) fn()
  }

  async load(songId: string, sessionId: string, rec: RecordingInfo, settings: SessionSettings): Promise<void> {
    this.update({ status: 'loading', error: null })
    this.ctx ??= new AudioContext({ latencyHint: 'playback' })
    const ctx = this.ctx
    const decode = async (url: string): Promise<AudioBuffer | null> => {
      const r = await fetch(url)
      return r.ok ? ctx.decodeAudioData(await r.arrayBuffer()) : null
    }
    try {
      const speed = settings.speedPct ?? 100
      const key = settings.semitones ?? 0
      const original = speed === 100 && key === 0
      const stemUrl = (s: 'vocals' | 'instrumental'): string => (original ? mediaUrl(songId, s) : variantUrl(songId, variantKey(speed, key), s))
      const [voice, vocals, music] = await Promise.all([decode(recordingUrl(songId, sessionId)), decode(stemUrl('vocals')), decode(stemUrl('instrumental'))])
      if (!voice) throw new Error('Recording not found')
      this.voice = voice
      this.stems = vocals && music ? { vocals, music } : null
      this.rate = speed / 100
      this.voiceStart = rec.startSample / rec.sampleRate
      this.update({ status: 'ready', stemsAvailable: !!this.stems, mode: this.stems ? this.snap.mode : 'me' })
    } catch (err) {
      this.update({ status: 'error', error: (err as Error).message })
    }
  }

  /** Song time where the recording starts and ends. */
  get span(): { start: number; end: number } {
    return { start: this.voiceStart * this.rate, end: (this.voiceStart + (this.voice?.duration ?? 0)) * this.rate }
  }

  setMode(mode: ReplayMode): void {
    if (mode !== 'me' && !this.stems) return
    const wasPlaying = this.snap.status === 'playing'
    const pos = this.getSongPosition()
    this.update({ mode })
    if (wasPlaying && pos !== null) void this.play(pos)
  }

  /** Plays from song time `fromSong` (default: where the recording starts). */
  async play(fromSong?: number): Promise<void> {
    const ctx = this.ctx
    if (!ctx || !this.voice) return
    this.stopSources()
    await ctx.resume()
    const b = Math.max(0, (fromSong ?? this.span.start) / this.rate) // practice-timeline position
    const when = ctx.currentTime + 0.05
    const gains: Record<string, number> = { voice: 1, vocals: this.snap.mode === 'full' ? 0.6 : 0, music: this.snap.mode === 'me' ? 0 : 0.75 }
    const start = (buf: AudioBuffer, gainValue: number, bufOffset: number): void => {
      if (gainValue <= 0) return
      const src = ctx.createBufferSource()
      const g = ctx.createGain()
      g.gain.value = gainValue
      src.buffer = buf
      src.connect(g).connect(ctx.destination)
      // A source that begins later on the timeline is scheduled later
      if (bufOffset < 0) src.start(when - bufOffset, 0)
      else if (bufOffset < buf.duration) src.start(when, bufOffset)
      else return
      this.sources.push(src)
    }
    start(this.voice, gains.voice!, b - this.voiceStart)
    if (this.stems) {
      start(this.stems.vocals, gains.vocals!, b)
      start(this.stems.music, gains.music!, b)
    }
    this.anchor = { ctxStart: when, bufStart: b }
    // Stop shortly after the recording ends
    const voiceEnd = this.voiceStart + this.voice.duration
    this.endTimer = setTimeout(() => this.pause(), Math.max(0, voiceEnd - b + 0.6) * 1000)
    this.update({ status: 'playing' })
  }

  pause(): void {
    this.stopSources()
    if (this.snap.status === 'playing') this.update({ status: 'ready' })
  }

  /** Current song time while playing, else null. */
  getSongPosition(): number | null {
    if (this.snap.status !== 'playing' || !this.anchor || !this.ctx) return null
    return (this.anchor.bufStart + Math.max(0, this.ctx.currentTime - this.anchor.ctxStart)) * this.rate
  }

  dispose(): void {
    this.stopSources()
    void this.ctx?.close()
    this.ctx = null
  }

  private stopSources(): void {
    if (this.endTimer) clearTimeout(this.endTimer)
    this.endTimer = null
    for (const s of this.sources) {
      try {
        s.stop()
      } catch {
        /* not started */
      }
      s.disconnect()
    }
    this.sources = []
    this.anchor = null
  }
}
