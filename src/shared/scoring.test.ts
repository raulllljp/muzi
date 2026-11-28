import { describe, expect, it } from 'vitest'
import { phrasesOf, pitchCredit, scoreTake, timingCredit, type ScoreOptions } from './scoring'

const HOP = 0.01
const O: ScoreOptions = { hopSec: HOP, octaveFree: true, toleranceCents: 40, zeroCreditCents: 120 }

/** Reference: 6 phrases of 3 notes (0.6 s each) separated by 0.5 s pauses; 30 c vibrato. */
function makeRef(): Float32Array {
  const notes = [[60, 62, 64], [65, 67, 65], [64, 62, 60], [67, 69, 67], [65, 64, 62], [60, 62, 60]]
  const frames: number[] = []
  for (const phrase of notes) {
    for (const m of phrase) for (let k = 0; k < 60; k++) frames.push(m + 0.3 * Math.sin(2 * Math.PI * 5.5 * k * HOP))
    for (let k = 0; k < 50; k++) frames.push(NaN)
  }
  return Float32Array.from(frames)
}
const ref = makeRef()
const all = (): Uint8Array => new Uint8Array(ref.length).fill(1)
const sing = (f: (m: number, i: number) => number): Float32Array => Float32Array.from(ref, (m, i) => (Number.isFinite(m) ? f(m, i) : NaN))
const shift = (a: Float32Array, frames: number): Float32Array => {
  const out = new Float32Array(a.length).fill(NaN)
  for (let i = 0; i < a.length; i++) if (i + frames >= 0 && i + frames < a.length) out[i + frames] = a[i]!
  return out
}

describe('credit curves', () => {
  it('pitch credit: full in tolerance, linear fade, zero beyond', () => {
    expect(pitchCredit(0, 40, 120)).toBe(1)
    expect(pitchCredit(40, 40, 120)).toBe(1)
    expect(pitchCredit(80, 40, 120)).toBeCloseTo(0.5)
    expect(pitchCredit(150, 40, 120)).toBe(0)
  })
  it('timing credit: full ≤ 80 ms, zero ≥ 400 ms', () => {
    expect(timingCredit(50)).toBe(1)
    expect(timingCredit(240)).toBeCloseTo(0.5)
    expect(timingCredit(500)).toBe(0)
  })
})

describe('scoreTake', () => {
  it('finds the six phrases', () => {
    expect(phrasesOf(Uint8Array.from(ref, (m) => (Number.isFinite(m) ? 1 : 0)))).toHaveLength(6)
  })

  it('splits long phrases at their biggest gap, keeping pieces loopable', () => {
    // 20 s of singing with short 0.1 s breaths every 2 s and one 0.12 s breath at 9 s
    const s = new Uint8Array(2000).fill(1)
    for (let t = 200; t < 2000; t += 200) s.fill(0, t, t + 10)
    s.fill(0, 900, 912)
    const ps = phrasesOf(s)
    expect(ps.length).toBeGreaterThanOrEqual(3)
    for (const [a, b] of ps) expect(b - a).toBeLessThanOrEqual(800)
    expect(ps.some(([, b]) => b === 900)).toBe(true) // cut at the biggest breath
  })

  it('a perfect singer scores ~100', () => {
    const r = scoreTake(ref, sing((m) => m), all(), [], O)
    expect(r.ok).toBe(true)
    expect(r.overall).toBeGreaterThanOrEqual(99)
    expect(r.coverage).toBeGreaterThan(0.99)
  })

  it('is lenient: a constant 30 cents sharp still gets full pitch credit', () => {
    const r = scoreTake(ref, sing((m) => m + 0.3), all(), [], O)
    expect(r.pitch).toBeGreaterThan(0.99)
    expect(r.medianSignedCents).toBeCloseTo(30, 0)
  })

  it('80 cents off earns half pitch credit', () => {
    const r = scoreTake(ref, sing((m) => m - 0.8), all(), [], O)
    expect(r.pitch).toBeCloseTo(0.5, 1)
    expect(r.medianSignedCents).toBeCloseTo(-80, 0)
  })

  it('wider vibrato than the original is not punished', () => {
    const r = scoreTake(ref, sing((m, i) => Math.round(m) + 0.5 * Math.sin(2 * Math.PI * 5.5 * i * HOP)), all(), [], O)
    expect(r.pitch).toBeGreaterThan(0.9)
  })

  it('octave-free: singing an octave lower is correct; strict mode is not', () => {
    const low = sing((m) => m - 12)
    const free = scoreTake(ref, low, all(), [], O)
    expect(free.overall).toBeGreaterThanOrEqual(99)
    expect(free.octaveShiftedShare).toBeGreaterThan(0.99)
    expect(scoreTake(ref, low, all(), [], { ...O, octaveFree: false }).pitch).toBe(0)
  })

  it('late by 200 ms: pitch intact, timing partly credited, lag reported', () => {
    const r = scoreTake(ref, shift(sing((m) => m), 20), all(), [], O)
    expect(r.pitch).toBeGreaterThan(0.97)
    expect(r.medianLagMs).toBeCloseTo(200, -1)
    expect(r.timing).toBeCloseTo(timingCredit(200), 1)
  })

  it('half the melody missing halves coverage', () => {
    const half = sing((m) => m)
    half.fill(NaN, Math.floor(ref.length / 2))
    expect(scoreTake(ref, half, all(), [], O).coverage).toBeCloseTo(0.5, 1)
  })

  it('only what was attempted is scored', () => {
    const attempted = all()
    attempted.fill(0, Math.floor(ref.length / 2))
    const half = sing((m) => m)
    half.fill(NaN, Math.floor(ref.length / 2))
    const r = scoreTake(ref, half, attempted, [], O)
    expect(r.overall).toBeGreaterThanOrEqual(99)
    expect(r.scoredSec).toBeLessThan(6.5)
  })

  it('unreliable reference stretches are never held against the singer', () => {
    const bad = sing((m) => m)
    bad.fill(NaN, 0, 300) // silent through the first ~3 s…
    const r = scoreTake(ref, bad, all(), [[0, 3.2]], O) // …which the reference marks unreliable
    expect(r.coverage).toBeGreaterThan(0.99)
  })

  it('identifies a consistently flat note', () => {
    const r = scoreTake(ref, sing((m) => (Math.round(m) === 67 ? m - 0.6 : m)), all(), [], O)
    expect(r.notes[0]?.midi).toBe(67)
    expect(r.notes[0]!.meanCents).toBeCloseTo(-60, -1)
  })

  it('wrong notes score low', () => {
    let seed = 7
    const rnd = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647)
    const r = scoreTake(ref, sing((m) => m + (rnd() < 0.5 ? -1 : 1) * (2 + Math.floor(rnd() * 4))), all(), [], O)
    expect(r.overall).toBeLessThan(45)
  })

  it('scores a full 6.5-minute song quickly', () => {
    const n = 39_000
    const big = Float32Array.from({ length: n }, (_, i) => (i % 300 < 260 ? 60 + ((i / 300) | 0) % 12 : NaN))
    const user = Float32Array.from(big, (m) => m + 0.2)
    const t = performance.now()
    const r = scoreTake(big, user, new Uint8Array(n).fill(1), [], O)
    expect(r.ok).toBe(true)
    expect(performance.now() - t).toBeLessThan(1000)
  })

  it('needs a few seconds of melody', () => {
    const attempted = new Uint8Array(ref.length)
    attempted.fill(1, 0, 100)
    expect(scoreTake(ref, sing((m) => m), attempted, [], O).ok).toBe(false)
  })

  it('per-phrase scores point at the weak phrase', () => {
    const u = sing((m) => m)
    const p = phrasesOf(Uint8Array.from(ref, (m) => (Number.isFinite(m) ? 1 : 0)))[3]!
    for (let i = p[0]; i < p[1]; i++) u[i] = ref[i]! + 2 // phrase 4 two semitones off
    const r = scoreTake(ref, u, all(), [], O)
    const worst = [...r.phrases].sort((a, b) => a.score - b.score)[0]!
    expect(worst.start).toBeCloseTo(p[0] * HOP, 1)
    expect(worst.pitch).toBe(0)
  })
})
