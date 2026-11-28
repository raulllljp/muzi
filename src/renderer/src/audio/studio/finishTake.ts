import { PITCH_TOLERANCE_CENTS, PITCH_ZERO_CREDIT_CENTS, type SessionSummary } from '@shared/ipc'
import { scoreTake } from '@shared/scoring'
import type { StudioEngine } from './StudioEngine'

export type FinishResult = { ok: true; session: SessionSummary } | { ok: false; reason: string }

/**
 * Scores the current take, saves it as a session (scores in the database, the
 * sung line in a file) and clears the take for the next attempt.
 */
export async function finishTake(engine: StudioEngine): Promise<FinishResult> {
  const songId = engine.getSnapshot().songId
  const pitch = engine.pitch
  if (!songId || !pitch) return { ok: false, reason: 'No song loaded.' }
  engine.pause()

  const snap = engine.getSnapshot()
  const settings = {
    latencyMs: snap.latencyMs,
    octaveFree: snap.octaveFree,
    toleranceCents: PITCH_TOLERANCE_CENTS,
    zeroCreditCents: PITCH_ZERO_CREDIT_CENTS,
    speedPct: snap.speedPct,
    semitones: snap.semitones,
  }
  const result = scoreTake(engine.ref, engine.user, engine.attempted, pitch.unreliable, { hopSec: engine.hopSec, ...settings })
  if (!result.ok) return { ok: false, reason: result.reason ?? 'Not enough singing to score yet.' }

  // Store only the attempted span of the take
  let first = engine.attempted.indexOf(1)
  let last = engine.attempted.lastIndexOf(1)
  if (first < 0) first = last = 0
  const midi: (number | null)[] = []
  const attempted: (0 | 1)[] = []
  for (let i = first; i <= last; i++) {
    const m = engine.user[i]!
    midi.push(Number.isFinite(m) ? Math.round(m * 100) / 100 : null)
    attempted.push(engine.attempted[i] ? 1 : 0)
  }

  const session = await window.muzi.sessions.save({
    songId,
    startedAt: engine.takeStartedAt || Date.now(),
    endedAt: Date.now(),
    result,
    settings,
    take: { hopSec: engine.hopSec, startFrame: first, midi, attempted },
  })
  engine.clearTake()
  return { ok: true, session }
}
