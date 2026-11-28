import { detectOnsets, estimateLatency, type CalibrationResult, type LevelFrame } from './calibration'
import type { StudioEngine } from './StudioEngine'

export const CALIBRATION_CLICKS = 10
const INTERVAL = 0.75 // s between clicks (80 BPM)
const LEAD_IN = 1.0

/**
 * Plays CALIBRATION_CLICKS clicks and measures when the user's "ta" arrives
 * at the microphone. The microphone must already be on.
 * `onClick(i)` fires (approximately) as click i is heard, for UI feedback.
 */
export async function runCalibration(engine: StudioEngine, onClick: (i: number) => void, signal: AbortSignal): Promise<CalibrationResult> {
  const ctx = engine.context()
  await ctx.resume()
  const start = ctx.currentTime + LEAD_IN
  const clicks = Array.from({ length: CALIBRATION_CLICKS }, (_, i) => start + i * INTERVAL)

  // A short, bright 1.5 kHz "tick" with a fast decay: easy to sing along to
  for (const t of clicks) {
    const osc = ctx.createOscillator()
    const env = ctx.createGain()
    osc.frequency.value = 1500
    env.gain.setValueAtTime(0, t)
    env.gain.linearRampToValueAtTime(0.6, t + 0.002)
    env.gain.exponentialRampToValueAtTime(0.001, t + 0.06)
    osc.connect(env).connect(ctx.destination)
    osc.start(t)
    osc.stop(t + 0.08)
  }

  const frames: LevelFrame[] = []
  const off = engine.onFrames((fs) => {
    for (const f of fs) frames.push({ t: f.t, rms: f.rms })
  })
  const outDelay = ctx.outputLatency || 0
  const timers = clicks.map((t, i) => setTimeout(() => onClick(i), (t - ctx.currentTime + outDelay) * 1000))

  try {
    await new Promise<void>((resolve, reject) => {
      const done = setTimeout(resolve, (clicks.at(-1)! - ctx.currentTime + 1.2) * 1000)
      signal.addEventListener('abort', () => {
        clearTimeout(done)
        reject(new DOMException('Calibration cancelled', 'AbortError'))
      })
    })
  } finally {
    off()
    timers.forEach(clearTimeout)
  }
  return estimateLatency(clicks, detectOnsets(frames))
}
