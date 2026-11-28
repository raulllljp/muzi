import { describe, expect, it } from 'vitest'
import { buildFeedback } from './feedback'
import type { ScoreResult } from './scoring'

const base: ScoreResult = {
  ok: true, overall: 80, pitch: 0.85, timing: 0.9, coverage: 0.9, meanAbsCents: 30, medianSignedCents: 0,
  withinTolerance: 0.7, medianLagMs: 20, octaveShiftedShare: 0, scoredSec: 60, phrases: [], notes: [],
}
const name = (m: number): string => ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'][m % 12] + String(Math.floor(m / 12) - 1)
const texts = (r: ScoreResult): string[] => buildFeedback(r, name, 40).items.map((i) => i.text)

describe('buildFeedback', () => {
  it('grades by score bands', () => {
    expect(buildFeedback({ ...base, overall: 90 }, name, 40).grade).toBe('Excellent')
    expect(buildFeedback({ ...base, overall: 40 }, name, 40).grade).toBe('Keep practising')
  })
  it('reports a flat tendency with the measured amount', () => {
    expect(texts({ ...base, medianSignedCents: -32 }).join(' ')).toMatch(/flat \(about 32 cents/)
  })
  it('names consistently missed notes', () => {
    expect(texts({ ...base, notes: [{ midi: 67, meanCents: -48, frames: 200 }] }).join(' ')).toMatch(/G4s were 48 cents flat/)
  })
  it('reports late entries', () => {
    expect(texts({ ...base, medianLagMs: 180 }).join(' ')).toMatch(/180 ms late/)
  })
  it('suggests the weakest phrases to practise, worst first', () => {
    const phrases = [
      { start: 10, end: 15, score: 65, pitch: 0.6, coverage: 0.9, timing: 0.9, lagMs: 0, scoredFrames: 300 },
      { start: 30, end: 36, score: 41, pitch: 0.3, coverage: 0.9, timing: 0.5, lagMs: 0, scoredFrames: 300 },
      { start: 50, end: 56, score: 92, pitch: 1, coverage: 1, timing: 1, lagMs: 0, scoredFrames: 300 },
    ]
    const f = buildFeedback({ ...base, phrases }, name, 40)
    expect(f.practise.map((p) => p.start)).toEqual([30, 10])
    expect(f.strongest?.start).toBe(50)
    expect(f.items[0]!.text).toMatch(/strongest phrase was 0:50–0:56/)
  })
})
