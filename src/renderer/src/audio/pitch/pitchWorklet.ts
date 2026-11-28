/// <reference lib="es2023" />
/**
 * AudioWorklet: live microphone pitch on the audio rendering thread.
 *
 * Every 10 ms it analyses the latest ~46 ms of (16 kHz-downsampled) audio with
 * YIN and posts { t, f0, clarity, rms }, where `t` is the AudioContext time at
 * the centre of the analysed window: the same clock that schedules playback,
 * so the main thread can line the voice up with the song exactly.
 */
import { Downsampler, rms, yin } from './yin'

// Minimal AudioWorkletGlobalScope typings
declare const sampleRate: number
declare const currentTime: number
declare function registerProcessor(name: string, ctor: unknown): void
declare class AudioWorkletProcessor {
  readonly port: MessagePort
}

export interface PitchFrame {
  /** AudioContext time (s) at the centre of the analysis window */
  t: number
  /** Hz, 0 = none */
  f0: number
  clarity: number
  /** RMS level of the window, linear 0..1 */
  rms: number
}

/** Raw microphone audio, posted only while voice recording is on. */
export interface RawAudio {
  kind: 'raw'
  /** AudioContext time of data[0] */
  t: number
  sampleRate: number
  data: Float32Array
}

const OUT_RATE = 16_000
const MIN_HZ = 70
const WINDOW = 512 // 32 ms integration window
const FRAME = WINDOW + Math.ceil(OUT_RATE / MIN_HZ) // + max lag ≈ 46 ms
const HOP = 160 // 10 ms
const SILENCE_RMS = 0.001 // ≈ −60 dBFS (mic auto-gain is off, so quiet mics stay quiet)

class PitchProcessor extends AudioWorkletProcessor {
  private ds = new Downsampler(sampleRate, OUT_RATE)
  private ring = new Float32Array(FRAME)
  private frame = new Float32Array(FRAME)
  private scratch = new Float32Array(2 * (Math.ceil(OUT_RATE / MIN_HZ) + 2))
  private write = 0 // total 16 kHz samples received
  private sinceHop = 0
  private t0 = -1 // context time of 16 kHz sample #0
  private batch: PitchFrame[] = []
  private mix = new Float32Array(128)

  constructor() {
    super()
    this.port.onmessage = (e: MessageEvent<{ type: string; on?: boolean }>) => {
      if (e.data?.type === 'reset') {
        this.write = 0
        this.sinceHop = 0
        this.t0 = -1
        this.ring.fill(0)
      } else if (e.data?.type === 'record') {
        this.recording = !!e.data.on
        this.raw = []
        this.rawLen = 0
      }
    }
  }

  // Raw voice capture (only while recording is switched on): ~100 ms batches
  private recording = false
  private raw: Float32Array[] = []
  private rawLen = 0
  private rawT0 = 0

  private captureRaw(block: Float32Array): void {
    if (!this.rawLen) this.rawT0 = currentTime
    this.raw.push(block.slice())
    this.rawLen += block.length
    if (this.rawLen >= sampleRate / 10) {
      const data = new Float32Array(this.rawLen)
      let o = 0
      for (const b of this.raw) {
        data.set(b, o)
        o += b.length
      }
      const msg: RawAudio = { kind: 'raw', t: this.rawT0, sampleRate, data }
      this.port.postMessage(msg, [data.buffer])
      this.raw = []
      this.rawLen = 0
    }
  }

  process(inputs: Float32Array[][]): boolean {
    const chans = inputs[0]
    if (!chans?.length) return true
    if (this.t0 < 0) this.t0 = currentTime
    // Sum every channel: a voice present on only one channel still comes through
    let ch = chans[0]!
    if (chans.length > 1) {
      if (this.mix.length !== ch.length) this.mix = new Float32Array(ch.length)
      this.mix.set(ch)
      for (let c = 1; c < chans.length; c++) {
        const other = chans[c]!
        for (let i = 0; i < other.length; i++) this.mix[i]! += other[i]!
      }
      ch = this.mix
    }
    if (this.recording) this.captureRaw(ch)

    this.ds.process(ch, (s) => {
      this.ring[this.write % FRAME] = s
      this.write++
      if (++this.sinceHop >= HOP && this.write >= FRAME) {
        this.sinceHop = 0
        this.analyse()
      }
    })

    if (this.batch.length) {
      this.port.postMessage(this.batch)
      this.batch = []
    }
    return true
  }

  private analyse(): void {
    // Unroll the ring buffer into chronological order
    const start = this.write % FRAME
    this.frame.set(this.ring.subarray(start), 0)
    this.frame.set(this.ring.subarray(0, start), FRAME - start)
    const level = rms(this.frame.subarray(FRAME - WINDOW))
    const t = this.t0 + (this.write - FRAME / 2) / OUT_RATE
    if (level < SILENCE_RMS) {
      this.batch.push({ t, f0: 0, clarity: 0, rms: level })
      return
    }
    const r = yin(this.frame, { sampleRate: OUT_RATE, minHz: MIN_HZ, maxHz: 1100 }, this.scratch)
    this.batch.push({ t, f0: r.f0, clarity: r.clarity, rms: level })
  }
}

registerProcessor('muzi-pitch', PitchProcessor)
