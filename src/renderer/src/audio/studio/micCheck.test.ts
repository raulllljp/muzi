import { describe, expect, it } from 'vitest'
import { analyseMicCheck, type MicCheckFrame } from './micCheck'

/** 1 s of room noise, then 4 s of singing at `rms`, pitched with probability `clear`. */
function take(rms: number, clear = 1, noise = 0.0003): MicCheckFrame[] {
  const out: MicCheckFrame[] = []
  for (let i = 0; i < 100; i++) out.push({ rms: noise, f0: 0, clarity: 0 })
  for (let i = 0; i < 400; i++) {
    const pitched = (i * 7919) % 100 < clear * 100
    out.push({ rms, f0: pitched ? 220 * 2 ** ((Math.sin(i / 5) * 0.2) / 12) : 0, clarity: pitched ? 0.9 : 0.3 })
  }
  return out
}

describe('analyseMicCheck', () => {
  it('a healthy level and clear voice is "good"', () => {
    const r = analyseMicCheck(take(0.05))
    expect(r.verdict).toBe('good')
    expect(r.levelDb).toBe(-26)
    expect(r.pitchedShare).toBeGreaterThan(0.95)
    expect(r.wobbleCents).toBeLessThan(25)
  })
  it('flags a very quiet mic with the measured level', () => {
    const r = analyseMicCheck(take(0.003))
    expect(r.verdict).toBe('very-quiet')
    expect(r.advice[0]).toMatch(/-50 dB/)
  })
  it('flags a mostly unpitched (breathy / noisy) signal', () => {
    const r = analyseMicCheck(take(0.05, 0.4))
    expect(r.verdict).toBe('unclear')
    expect(r.advice.join(' ')).toMatch(/40%/)
  })
  it('flags near-clipping input', () => {
    expect(analyseMicCheck(take(0.7)).verdict).toBe('loud')
  })
  it('regression: singing without any pause is not mistaken for silence', () => {
    const r = analyseMicCheck(take(0.05).slice(100)) // no quiet second at the start
    expect(r.verdict).toBe('good')
  })
  it('says so when it heard nothing', () => {
    expect(analyseMicCheck(take(0.0003)).verdict).toBe('silent')
  })
})
