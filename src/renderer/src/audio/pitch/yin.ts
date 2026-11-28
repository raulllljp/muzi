/**
 * YIN fundamental-frequency estimator (de Cheveigné & Kawahara, 2002), the
 * classic choice for real-time monophonic pitch: accurate, cheap, and its
 * "aperiodicity" doubles as a confidence measure.
 *
 * Steps: difference function → cumulative-mean normalisation → first dip
 * below the threshold → parabolic interpolation for sub-sample precision.
 *
 * Pure function so it runs both in the AudioWorklet and in unit tests.
 */

export interface YinResult {
  /** Hz, or 0 when no reliable pitch was found */
  f0: number
  /** 0..1, 1 = perfectly periodic (1 - aperiodicity at the chosen lag) */
  clarity: number
}

export interface YinOptions {
  sampleRate: number
  minHz?: number
  maxHz?: number
  /** Dip threshold on the normalised difference; lower = stricter */
  threshold?: number
}

/**
 * Estimates the pitch of `frame`. The frame must be at least
 * `window + sampleRate / minHz` samples long; `window` is half the frame by default.
 * `scratch` (length ≥ 2 · (maxLag + 1)) avoids allocations on the audio thread.
 */
export function yin(frame: Float32Array, opts: YinOptions, scratch?: Float32Array): YinResult {
  // 0.20 suits real singing voices (breathy, less periodic than synthetic tones)
  const { sampleRate, minHz = 70, maxHz = 1100, threshold = 0.2 } = opts
  const maxLag = Math.min(Math.floor(sampleRate / minHz), Math.floor(frame.length / 2))
  const minLag = Math.max(2, Math.floor(sampleRate / maxHz))
  const W = frame.length - maxLag
  // scratch holds both arrays: [0..maxLag] normalised, [maxLag+1 ..] raw
  const buf = scratch && scratch.length >= 2 * (maxLag + 1) ? scratch : new Float32Array(2 * (maxLag + 1))
  const d = buf.subarray(0, maxLag + 1)
  const raw = buf.subarray(maxLag + 1, 2 * (maxLag + 1))

  // 1. Difference function d(τ) = Σ (x[j] − x[j+τ])²
  d[0] = 0
  raw[0] = 0
  for (let tau = 1; tau <= maxLag; tau++) {
    let sum = 0
    for (let j = 0; j < W; j++) {
      const diff = frame[j]! - frame[j + tau]!
      sum += diff * diff
    }
    d[tau] = sum
    raw[tau] = sum
  }

  // 2. Cumulative mean normalised difference d'(τ) = d(τ) · τ / Σ_{1..τ} d
  let running = 0
  d[0] = 1
  for (let tau = 1; tau <= maxLag; tau++) {
    running += d[tau]!
    d[tau] = running > 0 ? (d[tau]! * tau) / running : 1
  }

  // 3. First lag below threshold, then walk to the bottom of that dip
  let best = -1
  for (let tau = minLag; tau <= maxLag; tau++) {
    if (d[tau]! < threshold) {
      while (tau + 1 <= maxLag && d[tau + 1]! < d[tau]!) tau++
      best = tau
      break
    }
  }
  if (best < 0) {
    // No dip under the threshold: report the global minimum as low-confidence
    let min = Infinity
    for (let tau = minLag; tau <= maxLag; tau++) {
      if (d[tau]! < min) {
        min = d[tau]!
        best = tau
      }
    }
    return { f0: 0, clarity: Math.max(0, 1 - min) }
  }

  // 4. Parabolic interpolation around the dip, on the raw difference function
  //    (the normalised one is biased, which costs ~8 cents near 1 kHz at 16 kHz)
  let refined = best
  if (best > minLag && best < maxLag) {
    const a = raw[best - 1]!
    const b = raw[best]!
    const c = raw[best + 1]!
    const denom = a - 2 * b + c
    if (denom !== 0) refined = best + (0.5 * (a - c)) / denom
  }
  return { f0: sampleRate / refined, clarity: Math.max(0, Math.min(1, 1 - d[best]!)) }
}

/** Root-mean-square level of a frame. */
export function rms(frame: Float32Array): number {
  let s = 0
  for (let i = 0; i < frame.length; i++) s += frame[i]! * frame[i]!
  return Math.sqrt(s / Math.max(1, frame.length))
}

/**
 * Streaming downsampler to 16 kHz: a 4th-order low-pass (two cascaded biquads
 * at 6.5 kHz) followed by fractional-step linear interpolation.
 * 16 kHz keeps YIN cheap while covering every sung fundamental and its
 * first harmonics.
 */
export class Downsampler {
  readonly outRate: number
  private readonly step: number
  private phase = 0
  private prev = 0
  private readonly z = new Float64Array(4) // biquad states
  private readonly b: [number, number, number]
  private readonly a: [number, number]

  constructor(inRate: number, outRate = 16_000) {
    this.outRate = outRate
    this.step = inRate / outRate
    // RBJ low-pass, Q = 1/√2
    const f0 = Math.min(6500, outRate * 0.42)
    const w = (2 * Math.PI * f0) / inRate
    const alpha = Math.sin(w) / Math.SQRT2
    const cos = Math.cos(w)
    const a0 = 1 + alpha
    this.b = [((1 - cos) / 2) / a0, (1 - cos) / a0, ((1 - cos) / 2) / a0]
    this.a = [(-2 * cos) / a0, (1 - alpha) / a0]
  }

  private filter(x: number): number {
    const [b0, b1, b2] = this.b
    const [a1, a2] = this.a
    const z = this.z
    // Biquad 1 (transposed direct form II)
    const y1 = b0 * x + z[0]!
    z[0] = b1 * x - a1 * y1 + z[1]!
    z[1] = b2 * x - a2 * y1
    // Biquad 2
    const y2 = b0 * y1 + z[2]!
    z[2] = b1 * y1 - a1 * y2 + z[3]!
    z[3] = b2 * y1 - a2 * y2
    return y2
  }

  /** Feeds input samples; calls `emit` for each output sample. */
  process(input: Float32Array, emit: (sample: number) => void): void {
    for (let i = 0; i < input.length; i++) {
      const y = this.filter(input[i]!)
      // Output samples fall between prev (at -1) and y (at 0) in input-sample units
      while (this.phase <= 1) {
        emit(this.prev + (y - this.prev) * this.phase)
        this.phase += this.step
      }
      this.phase -= 1
      this.prev = y
    }
  }
}
