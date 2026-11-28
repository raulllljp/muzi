/**
 * Latency calibration maths.
 *
 * The user hears clicks (scheduled at known AudioContext times) and says "ta"
 * on each one. Each voice onset arrives in the microphone stream later than
 * its click was scheduled by: output delay (Bluetooth!) + input delay + the
 * person's own small timing error. The median over many clicks is the
 * round-trip latency Muzi subtracts when placing your voice on the song timeline.
 */

export interface LevelFrame {
  /** AudioContext time at the centre of the measurement window */
  t: number
  rms: number
}

/** Rising edges in a level series: quiet for ≥ `quietSec`, then above threshold. */
export function detectOnsets(frames: LevelFrame[], quietSec = 0.15): number[] {
  if (!frames.length) return []
  const sorted = [...frames].sort((a, b) => a.rms - b.rms)
  const floor = sorted[Math.floor(sorted.length * 0.2)]!.rms
  const threshold = Math.max(0.01, floor * 6)
  const onsets: number[] = []
  let quietSince = frames[0]!.t
  let above = false
  for (const f of frames) {
    if (f.rms >= threshold) {
      if (!above && f.t - quietSince >= quietSec) onsets.push(f.t)
      above = true
    } else {
      if (above) quietSince = f.t
      above = false
    }
  }
  return onsets
}

export interface CalibrationResult {
  ok: boolean
  /** Round-trip latency (s) */
  latency: number
  /** Median absolute deviation of the matched offsets (s): consistency */
  spread: number
  matched: number
  reason?: string
}

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2
}

/**
 * Matches each click (after the first `warmup`) to the first onset within
 * [click, click + maxLatency] and returns the robust latency estimate.
 */
export function estimateLatency(clicks: number[], onsets: number[], { warmup = 2, maxLatency = 0.7, minMatches = 5, maxSpread = 0.045 } = {}): CalibrationResult {
  const offsets: number[] = []
  for (const c of clicks.slice(warmup)) {
    const o = onsets.find((t) => t >= c - 0.02 && t <= c + maxLatency)
    if (o !== undefined) offsets.push(o - c)
  }
  if (offsets.length < minMatches) {
    return { ok: false, latency: 0, spread: 0, matched: offsets.length, reason: 'Muzi heard too few of your “ta”s. Sing a short, clear “ta” on every click, a bit louder.' }
  }
  const latency = median(offsets)
  const spread = median(offsets.map((o) => Math.abs(o - latency)))
  // Most taps must agree with the estimate, not just the median ones
  const agreeing = offsets.filter((o) => Math.abs(o - latency) <= 0.06).length / offsets.length
  if (spread > maxSpread || agreeing < 0.7) {
    return { ok: false, latency, spread, matched: offsets.length, reason: 'Your “ta”s were uneven. Try again and land each one exactly on the click you hear.' }
  }
  return { ok: true, latency: Math.max(0, latency), spread, matched: offsets.length }
}
