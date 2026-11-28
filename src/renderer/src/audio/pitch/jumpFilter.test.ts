import { describe, expect, it } from 'vitest'
import { JumpFilter } from './jumpFilter'

const run = (values: number[]): number[] => {
  const f = new JumpFilter()
  return values.map((v) => f.push(v))
}

describe('JumpFilter', () => {
  it('passes a normal melody untouched, including vibrato and steps', () => {
    const melody = [60, 60.3, 59.8, 60.1, 62, 62.2, 64, 64.1, 63.9, 67, 67.2]
    expect(run(melody)).toEqual(melody)
  })

  it('removes single-frame octave and harmonic spikes', () => {
    const out = run([60, 60, 60, 60, 72, 60, 60, 79, 60, 48, 60])
    expect(out[4]).toBeNaN()
    expect(out[7]).toBeNaN()
    expect(out[9]).toBeNaN()
    expect(out.filter(Number.isFinite).every((v) => v === 60)).toBe(true)
  })

  it('removes a two-frame glitch too', () => {
    const out = run([60, 60, 60, 75, 75, 60, 60])
    expect(out.slice(3, 5).every(Number.isNaN)).toBe(true)
    expect(out[5]).toBe(60)
  })

  it('accepts a genuine leap once it is sustained', () => {
    const out = run([60, 60, 60, 60, 72, 72, 72, 72, 72])
    expect(out.slice(4, 6).every(Number.isNaN)).toBe(true) // 20 ms confirmation
    expect(out.slice(6)).toEqual([72, 72, 72])
  })

  it('lets a new phrase start anywhere after a pause', () => {
    const f = new JumpFilter()
    ;[60, 60, 60, 60].forEach((v) => f.push(v))
    for (let i = 0; i < 30; i++) f.push(NaN)
    expect(f.push(74)).toBe(74)
  })
})
