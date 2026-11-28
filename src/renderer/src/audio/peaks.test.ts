import { describe, expect, it } from 'vitest'
import { computePeaks } from './peaks'

describe('computePeaks', () => {
  it('captures min and max per bucket', () => {
    const ch = new Float32Array([0, 0.5, -0.25, 0, 1, -1, 0.1, 0.2])
    const p = computePeaks([ch], 2)
    expect([...p.max]).toEqual([0.5, 1])
    expect([...p.min]).toEqual([-0.25, -1])
    expect(p.absMax).toBe(1)
  })

  it('averages channels to mono', () => {
    const l = new Float32Array([1, 1])
    const r = new Float32Array([-1, 0])
    const p = computePeaks([l, r], 1)
    expect(p.max[0]).toBe(0.5)
    expect(p.min[0]).toBe(0)
  })

  it('never returns more buckets than samples, and handles silence', () => {
    const p = computePeaks([new Float32Array(3)], 100)
    expect(p.min.length).toBe(3)
    expect(p.absMax).toBe(0)
  })

  it('a full-scale sine peaks near ±amplitude in every bucket', () => {
    const sr = 8000
    const ch = new Float32Array(sr).map((_, i) => 0.8 * Math.sin((2 * Math.PI * 200 * i) / sr))
    const p = computePeaks([ch], 20) // 400 samples per bucket = 10 cycles
    for (let i = 0; i < 20; i++) {
      expect(p.max[i]).toBeGreaterThan(0.79)
      expect(p.min[i]).toBeLessThan(-0.79)
    }
  })
})
