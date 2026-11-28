import { describe, expect, it } from 'vitest'
import { detectOnsets, estimateLatency, type LevelFrame } from './calibration'
import { centsBetween, foldToReference, guidance, hzToMidi, refAt, songTimeAt, viewRange } from './timeline'

describe('songTimeAt', () => {
  const anchor = { ctxStart: 10, songStart: 30, loop: null }
  it('advances 1:1 with the audio clock', () => {
    expect(songTimeAt(12.5, anchor)).toBeCloseTo(32.5)
  })
  it('wraps inside a loop exactly like Web Audio looping', () => {
    const looped = { ctxStart: 0, songStart: 10, loop: { start: 10, end: 14 } }
    expect(songTimeAt(3.9, looped)).toBeCloseTo(13.9)
    expect(songTimeAt(4.1, looped)).toBeCloseTo(10.1)
    expect(songTimeAt(9, looped)).toBeCloseTo(11) // 2 loops + 1 s
  })
  it('only wraps once the playhead reaches the loop end when starting before it', () => {
    const a = { ctxStart: 0, songStart: 5, loop: { start: 10, end: 12 } }
    expect(songTimeAt(6, a)).toBeCloseTo(11)
    expect(songTimeAt(7.5, a)).toBeCloseTo(10.5)
  })
})

describe('pitch comparison', () => {
  it('converts Hz to MIDI', () => {
    expect(hzToMidi(440)).toBeCloseTo(69)
    expect(hzToMidi(261.6256)).toBeCloseTo(60, 3)
  })
  it('folds an octave-low singer onto the reference', () => {
    const r = foldToReference(52.1, 64) // sang E3 (+10 c) against E4
    expect(r.midi).toBeCloseTo(64.1)
    expect(r.octaves).toBe(-1)
    expect(centsBetween(r.midi, 64)).toBeCloseTo(10)
  })
  it('does not fold when already in the right octave', () => {
    expect(foldToReference(63.6, 64)).toEqual({ midi: 63.6, octaves: 0 })
  })
  it('gives higher / lower / on guidance around the tolerance', () => {
    expect(guidance(-40, 25)).toBe('higher')
    expect(guidance(30, 25)).toBe('lower')
    expect(guidance(-20, 25)).toBe('on')
    expect(guidance(NaN, 25)).toBe('none')
  })
  it('looks up the reference by time', () => {
    const ref = Float32Array.from([NaN, 60, 61, 62])
    expect(refAt(ref, 0.01, 0.021)).toBe(61)
    expect(refAt(ref, 0.01, 0)).toBeNaN()
    expect(refAt(ref, 0.01, 5)).toBeNaN()
  })
})

describe('viewRange', () => {
  it('pads and enforces a minimum span', () => {
    const ref = Float32Array.from([60, 62, NaN, 64])
    const r = viewRange(ref, 0, 4)!
    expect(r.hi - r.lo).toBeGreaterThanOrEqual(14)
    expect(r.lo).toBeLessThan(60)
    expect(r.hi).toBeGreaterThan(64)
  })
  it('returns null when nobody sings in view', () => {
    expect(viewRange(Float32Array.from([NaN, NaN]), 0, 2)).toBeNull()
  })
})

describe('latency calibration', () => {
  /** Simulated mic level: quiet floor, a 120 ms "ta" starting `lat` after each click (± jitter). */
  function simulate(clicks: number[], lat: number, jitter: number[], missEvery = 0): LevelFrame[] {
    const frames: LevelFrame[] = []
    for (let t = 0; t < clicks.at(-1)! + 1.5; t += 0.01) {
      let rms = 0.003
      clicks.forEach((c, i) => {
        if (missEvery && i % missEvery === 0) return
        const on = c + lat + (jitter[i % jitter.length] ?? 0)
        if (t >= on && t < on + 0.12) rms = 0.15
      })
      frames.push({ t, rms })
    }
    return frames
  }
  const clicks = Array.from({ length: 10 }, (_, i) => 1 + i * 0.75)

  it('recovers a Bluetooth-sized latency within 15 ms despite human jitter', () => {
    const frames = simulate(clicks, 0.24, [0.012, -0.018, 0.005, 0.02, -0.01])
    const r = estimateLatency(clicks, detectOnsets(frames))
    expect(r.ok).toBe(true)
    expect(Math.abs(r.latency - 0.24)).toBeLessThan(0.015)
  })

  it('works for a low-latency wired setup', () => {
    const r = estimateLatency(clicks, detectOnsets(simulate(clicks, 0.03, [0])))
    expect(r.ok).toBe(true)
    expect(Math.abs(r.latency - 0.03)).toBeLessThan(0.015)
  })

  it('fails with a clear reason when too few “ta”s are heard', () => {
    const r = estimateLatency(clicks, detectOnsets(simulate(clicks, 0.2, [0], 2)).slice(0, 3))
    expect(r.ok).toBe(false)
    expect(r.reason).toMatch(/too few/)
  })

  it('fails when the timing is inconsistent', () => {
    const r = estimateLatency(clicks, detectOnsets(simulate(clicks, 0.25, [0.15, -0.1, 0.12, -0.13, 0.1])))
    expect(r.ok).toBe(false)
    expect(r.reason).toMatch(/uneven/)
  })
})
