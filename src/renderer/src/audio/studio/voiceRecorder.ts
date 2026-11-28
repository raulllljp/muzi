/**
 * Holds the singer's voice for the current take, placed by position on the
 * practice timeline (the playing buffer's time, i.e. song time ÷ speed), so it
 * replays in sync with the music at the speed it was sung.
 *
 * Stored as 16-bit mono at 24 kHz (plenty for a voice, and a native Opus rate).
 * Re-singing a section (loops, seeking back) overwrites it, exactly like the
 * pitch take does.
 */
export const REC_RATE = 24_000

export class VoiceRecorder {
  readonly pcm: Int16Array
  private first = Infinity
  private last = -1

  constructor(durationSec: number) {
    this.pcm = new Int16Array(Math.ceil(durationSec * REC_RATE) + REC_RATE)
  }

  get hasData(): boolean {
    return this.last >= this.first
  }

  /** Seconds of the timeline that contain recorded audio (first to last written sample). */
  get spanSec(): number {
    return this.hasData ? (this.last - this.first + 1) / REC_RATE : 0
  }

  /**
   * Writes `samples` (at `inRate`) whose first sample belongs at timeline
   * position `startSec`. Resamples by linear interpolation.
   */
  write(startSec: number, samples: Float32Array, inRate: number): void {
    if (!samples.length || !Number.isFinite(startSec)) return
    const endSec = startSec + samples.length / inRate
    const j0 = Math.max(0, Math.ceil(startSec * REC_RATE))
    const j1 = Math.min(this.pcm.length - 1, Math.floor(endSec * REC_RATE) - 1)
    for (let j = j0; j <= j1; j++) {
      const pos = (j / REC_RATE - startSec) * inRate
      const i = Math.floor(pos)
      const f = pos - i
      const a = samples[i] ?? 0
      const b = samples[i + 1] ?? a
      const v = Math.max(-1, Math.min(1, a + (b - a) * f))
      this.pcm[j] = Math.round(v * 32767)
    }
    if (j1 >= j0) {
      this.first = Math.min(this.first, j0)
      this.last = Math.max(this.last, j1)
    }
  }

  /** The recorded span: its offset on the timeline (in samples) and a copy of the audio. */
  extract(): { startSample: number; pcm: Int16Array } | null {
    if (!this.hasData) return null
    return { startSample: this.first, pcm: this.pcm.slice(this.first, this.last + 1) }
  }
}
