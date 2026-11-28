import { describe, expect, it } from 'vitest'
import { Downsampler, rms, yin } from './yin'

const SR = 16_000
const FRAME = 512 + Math.ceil(SR / 70) // window + max lag

/** Voice-like harmonic tone (1/k partials), optionally with noise. */
function tone(f0: number, sr = SR, n = FRAME, noise = 0, partials = 8): Float32Array {
  const out = new Float32Array(n)
  let seed = 1
  const rand = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1
  for (let i = 0; i < n; i++) {
    let v = 0
    for (let k = 1; k <= partials; k++) v += (0.5 / k) * Math.sin((2 * Math.PI * f0 * k * i) / sr)
    out[i] = v * 0.4 + noise * rand()
  }
  return out
}

const cents = (est: number, truth: number): number => 1200 * Math.log2(est / truth)

describe('yin', () => {
  it.each([82.4, 110, 196, 261.6, 440, 659.3, 987.8])('tracks %d Hz within 5 cents', (f) => {
    const r = yin(tone(f), { sampleRate: SR })
    expect(Math.abs(cents(r.f0, f))).toBeLessThan(5)
    expect(r.clarity).toBeGreaterThan(0.85)
  })

  it('is robust to moderate noise (SNR ≈ 15 dB)', () => {
    const r = yin(tone(220, SR, FRAME, 0.05), { sampleRate: SR })
    expect(Math.abs(cents(r.f0, 220))).toBeLessThan(10)
  })

  it('does not jump an octave on a weak fundamental', () => {
    // Fundamental quieter than the 2nd harmonic: a classic octave-error trap
    const n = FRAME
    const x = new Float32Array(n)
    for (let i = 0; i < n; i++) {
      const t = (2 * Math.PI * 200 * i) / SR
      x[i] = 0.1 * Math.sin(t) + 0.3 * Math.sin(2 * t) + 0.15 * Math.sin(3 * t)
    }
    expect(Math.abs(cents(yin(x, { sampleRate: SR }).f0, 200))).toBeLessThan(10)
  })

  it('reports no pitch for silence or white noise', () => {
    expect(yin(new Float32Array(FRAME), { sampleRate: SR }).f0).toBe(0)
    const noise = tone(0, SR, FRAME, 0.3, 0)
    const r = yin(noise, { sampleRate: SR })
    expect(r.f0 === 0 || r.clarity < 0.5).toBe(true)
  })

  it('rms of a full-scale sine is 1/√2', () => {
    const s = new Float32Array(1600).map((_, i) => Math.sin((2 * Math.PI * 100 * i) / SR))
    expect(rms(s)).toBeCloseTo(Math.SQRT1_2, 2)
  })
})

describe('Downsampler', () => {
  it.each([44_100, 48_000])('48k/44.1k → 16k keeps pitch exact (%d Hz in)', (inRate) => {
    const ds = new Downsampler(inRate)
    const input = tone(330, inRate, inRate) // 1 s
    const out: number[] = []
    // feed in odd-sized blocks like the audio thread does
    for (let i = 0; i < input.length; i += 128) ds.process(input.subarray(i, i + 128), (s) => out.push(s))
    expect(out.length).toBeGreaterThan(15_990)
    expect(out.length).toBeLessThan(16_010)
    const frame = Float32Array.from(out.slice(4000, 4000 + FRAME))
    expect(Math.abs(cents(yin(frame, { sampleRate: 16_000 }).f0, 330))).toBeLessThan(5)
  })

  it('attenuates content above the new Nyquist', () => {
    const inRate = 48_000
    const ds = new Downsampler(inRate)
    const out: number[] = []
    ds.process(tone(12_000, inRate, inRate, 0, 1), (s) => out.push(s))
    expect(rms(Float32Array.from(out.slice(2000)))).toBeLessThan(0.01)
  })
})
