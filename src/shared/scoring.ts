/**
 * Melody Match scoring: how closely a take follows the reference melody.
 * Pure and deterministic; every reported number traces back to this file.
 *
 *  1. Scored frames: attempted (playing + mic on) ∧ reference voiced ∧ reference reliable.
 *  2. Both contours get a 110 ms rolling median (vibrato centre, not every wobble).
 *  3. The reference is split into phrases at pauses > 0.15 s (phrases over 8 s are
 *     split again at their biggest gap). Each phrase may slide
 *     by up to ±0.35 s to line up with the singer (lag chosen to minimise pitch error
 *     and missing frames). |lag| becomes the phrase's timing: full marks ≤ 80 ms,
 *     linear to zero at 400 ms.
 *  4. Pitch credit per frame (octave-folded if enabled): 1 within ±tolerance,
 *     fading linearly to 0 at ±zeroCredit cents.
 *  5. Coverage = aligned frames where the singer was voiced / scored frames.
 *  6. Melody Match = 100 · (0.55·pitch + 0.25·timing + 0.20·coverage).
 *
 * This measures similarity to one recording's melody, not singing ability.
 */

export interface ScoreOptions {
  hopSec: number
  octaveFree: boolean
  toleranceCents: number
  zeroCreditCents: number
  maxLagSec?: number
}

export interface PhraseScore {
  start: number // s
  end: number // s
  score: number // 0..100
  pitch: number // 0..1
  coverage: number // 0..1
  timing: number // 0..1
  lagMs: number // + = singer late
  scoredFrames: number
}

export interface NoteTendency {
  midi: number
  meanCents: number // signed, + = sharp
  frames: number
}

export interface ScoreResult {
  ok: boolean
  reason?: string
  overall: number // 0..100
  pitch: number // 0..1
  timing: number // 0..1
  coverage: number // 0..1
  meanAbsCents: number
  medianSignedCents: number
  withinTolerance: number // 0..1 of voiced aligned frames
  medianLagMs: number
  octaveShiftedShare: number // 0..1 of matched frames sung in another octave
  scoredSec: number
  phrases: PhraseScore[]
  notes: NoteTendency[]
}

export const WEIGHTS = { pitch: 0.55, timing: 0.25, coverage: 0.2 } as const
const SMOOTH = 11 // frames (110 ms)
const PHRASE_GAP = 15 // frames (0.15 s): a breath between phrases
const MAX_PHRASE = 800 // frames (8 s): longer phrases are split at their biggest gap
const MIN_PHRASE = 150 // frames (1.5 s): never split off a piece shorter than this
const TIMING_FULL_MS = 80
const TIMING_ZERO_MS = 400

export function rollingMedian(a: Float32Array, size = SMOOTH): Float32Array {
  const out = new Float32Array(a.length).fill(NaN)
  const half = size >> 1
  const win: number[] = []
  for (let i = 0; i < a.length; i++) {
    if (!Number.isFinite(a[i]!)) continue
    win.length = 0
    for (let j = Math.max(0, i - half); j <= Math.min(a.length - 1, i + half); j++) {
      const v = a[j]!
      if (Number.isFinite(v)) win.push(v)
    }
    win.sort((x, y) => x - y)
    out[i] = win[win.length >> 1]!
  }
  return out
}

/** Signed cents of user vs ref, folded to the nearest octave when allowed. */
function errorCents(user: number, ref: number, octaveFree: boolean): { cents: number; shifted: boolean } {
  let d = (user - ref) * 100
  let shifted = false
  if (octaveFree) {
    const k = Math.round(d / 1200)
    if (k !== 0) shifted = true
    d -= k * 1200
  }
  return { cents: d, shifted }
}

export function pitchCredit(absCents: number, tol: number, zero: number): number {
  if (absCents <= tol) return 1
  if (absCents >= zero) return 0
  return 1 - (absCents - tol) / (zero - tol)
}

export function timingCredit(absLagMs: number): number {
  if (absLagMs <= TIMING_FULL_MS) return 1
  if (absLagMs >= TIMING_ZERO_MS) return 0
  return 1 - (absLagMs - TIMING_FULL_MS) / (TIMING_ZERO_MS - TIMING_FULL_MS)
}

const median = (xs: number[]): number => {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2
}

/**
 * Reference phrases: runs of scored frames, split at pauses longer than
 * PHRASE_GAP; any phrase longer than MAX_PHRASE is split again at its largest
 * internal gap (or in half if it has none), so each phrase is a loopable chunk.
 */
export function phrasesOf(scored: Uint8Array): [number, number][] {
  const out: [number, number][] = []
  let start = -1
  let last = -1
  for (let i = 0; i < scored.length; i++) {
    if (!scored[i]) continue
    if (start < 0) start = i
    else if (i - last > PHRASE_GAP) {
      out.push([start, last + 1])
      start = i
    }
    last = i
  }
  if (start >= 0) out.push([start, last + 1])
  return out.flatMap((p) => splitLong(p, scored))
}

function splitLong([a, b]: [number, number], scored: Uint8Array): [number, number][] {
  if (b - a <= MAX_PHRASE) return [[a, b]]
  // Largest run of unscored frames inside, away from the edges
  let bestAt = -1
  let bestLen = 0
  let runStart = -1
  for (let i = a + MIN_PHRASE; i < b - MIN_PHRASE; i++) {
    if (!scored[i]) {
      if (runStart < 0) runStart = i
      if (i - runStart + 1 > bestLen) {
        bestLen = i - runStart + 1
        bestAt = runStart
      }
    } else runStart = -1
  }
  const cut = bestAt >= 0 ? bestAt : a + Math.floor((b - a) / 2)
  const end1 = bestAt >= 0 ? bestAt : cut
  const start2 = bestAt >= 0 ? bestAt + bestLen : cut
  return [...splitLong([a, end1], scored), ...splitLong([start2, b], scored)]
}

export function scoreTake(
  refRaw: Float32Array,
  userRaw: Float32Array,
  attempted: Uint8Array,
  unreliable: [number, number][],
  o: ScoreOptions,
): ScoreResult {
  const n = Math.min(refRaw.length, userRaw.length, attempted.length)
  const ref = rollingMedian(refRaw.subarray(0, n))
  const user = rollingMedian(userRaw.subarray(0, n))
  const maxLag = Math.round((o.maxLagSec ?? 0.35) / o.hopSec)

  const reliable = new Uint8Array(n).fill(1)
  for (const [a, b] of unreliable) reliable.fill(0, Math.max(0, Math.floor(a / o.hopSec)), Math.min(n, Math.ceil(b / o.hopSec)))
  const scored = new Uint8Array(n)
  let scoredCount = 0
  for (let i = 0; i < n; i++) {
    if (attempted[i] && reliable[i] && Number.isFinite(ref[i]!)) {
      scored[i] = 1
      scoredCount++
    }
  }
  const empty: ScoreResult = {
    ok: false, overall: 0, pitch: 0, timing: 0, coverage: 0, meanAbsCents: 0, medianSignedCents: 0,
    withinTolerance: 0, medianLagMs: 0, octaveShiftedShare: 0, scoredSec: scoredCount * o.hopSec, phrases: [], notes: [],
  }
  if (scoredCount * o.hopSec < 3) return { ...empty, reason: 'Sing along for at least a few seconds of the melody to get a score.' }

  const phrases: PhraseScore[] = []
  let creditSum = 0
  let matched = 0
  let covered = 0
  let shiftedCount = 0
  let within = 0
  let absSum = 0
  const signed: number[] = []
  const lags: number[] = []
  let timingWeighted = 0
  let timingWeight = 0
  const noteAcc = new Map<number, { sum: number; n: number }>()

  for (const [a, b] of phrasesOf(scored)) {
    // 1. Best lag for this phrase
    let bestLag = 0
    let bestCost = Infinity
    for (let lag = -maxLag; lag <= maxLag; lag++) {
      let cost = 0
      let count = 0
      for (let i = a; i < b; i++) {
        if (!scored[i]) continue
        count++
        const u = user[i + lag]
        if (u === undefined || !Number.isFinite(u)) cost += 1
        else cost += Math.min(Math.abs(errorCents(u, ref[i]!, o.octaveFree).cents), 300) / 300
      }
      cost = cost / Math.max(1, count) + (0.05 * Math.abs(lag)) / maxLag // prefer the smaller shift on ties
      if (cost < bestCost) {
        bestCost = cost
        bestLag = lag
      }
    }

    // 2. Score the phrase at that lag
    let pCredit = 0
    let pMatched = 0
    let pScored = 0
    for (let i = a; i < b; i++) {
      if (!scored[i]) continue
      pScored++
      const u = user[i + bestLag]
      if (u === undefined || !Number.isFinite(u)) continue
      const { cents, shifted } = errorCents(u, ref[i]!, o.octaveFree)
      const c = pitchCredit(Math.abs(cents), o.toleranceCents, o.zeroCreditCents)
      pCredit += c
      pMatched++
      if (shifted) shiftedCount++
      if (Math.abs(cents) <= o.toleranceCents) within++
      absSum += Math.abs(cents)
      signed.push(cents)
      const note = Math.round(ref[i]!)
      const acc = noteAcc.get(note) ?? { sum: 0, n: 0 }
      acc.sum += cents
      acc.n++
      noteAcc.set(note, acc)
    }
    const coverage = pMatched / Math.max(1, pScored)
    const pitch = pMatched ? pCredit / pMatched : 0
    const lagMs = bestLag * o.hopSec * 1000
    // Timing is only meaningful where the singer actually sang the phrase
    const timing = coverage >= 0.3 ? timingCredit(Math.abs(lagMs)) : 0
    if (coverage >= 0.3) {
      timingWeighted += timing * pScored
      timingWeight += pScored
      lags.push(lagMs)
    }
    creditSum += pCredit
    matched += pMatched
    covered += pScored
    phrases.push({
      start: a * o.hopSec, end: b * o.hopSec, pitch, coverage, timing, lagMs, scoredFrames: pScored,
      score: Math.round(100 * (WEIGHTS.pitch * pitch + WEIGHTS.timing * timing + WEIGHTS.coverage * coverage)),
    })
  }

  const pitch = matched ? creditSum / matched : 0
  const coverage = matched / Math.max(1, covered)
  const timing = timingWeight ? timingWeighted / timingWeight : 0
  const notes: NoteTendency[] = [...noteAcc.entries()]
    .filter(([, v]) => v.n >= 30)
    .map(([midi, v]) => ({ midi, meanCents: v.sum / v.n, frames: v.n }))
    .sort((x, y) => Math.abs(y.meanCents) - Math.abs(x.meanCents))

  return {
    ok: true,
    overall: Math.round(100 * (WEIGHTS.pitch * pitch + WEIGHTS.timing * timing + WEIGHTS.coverage * coverage)),
    pitch, timing, coverage,
    meanAbsCents: matched ? absSum / matched : 0,
    medianSignedCents: median(signed),
    withinTolerance: matched ? within / matched : 0,
    medianLagMs: median(lags),
    octaveShiftedShare: matched ? shiftedCount / matched : 0,
    scoredSec: scoredCount * o.hopSec,
    phrases,
    notes,
  }
}
