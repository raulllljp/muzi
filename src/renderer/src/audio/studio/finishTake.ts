import { PITCH_TOLERANCE_CENTS, PITCH_ZERO_CREDIT_CENTS, type SessionSummary } from '@shared/ipc'
import { scoreTake } from '@shared/scoring'
import type { StudioEngine } from './StudioEngine'
import { REC_RATE } from './voiceRecorder'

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

  // Voice recording (only if switched on for this visit). The outcome is noted
  // for the report, so a missing recording is always explained, never silent.
  const rec = engine.takeRecording()
  if (!snap.recording) recordingNotes.set(session.id, 'off')
  else if (!rec || rec.seconds < 1) recordingNotes.set(session.id, 'empty')
  else {
    try {
      const pcm = rec.pcm.buffer.slice(rec.pcm.byteOffset, rec.pcm.byteOffset + rec.pcm.byteLength) as ArrayBuffer
      await window.muzi.sessions.saveRecording(session.id, { sampleRate: REC_RATE, startSample: rec.startSample, pcm })
      session.hasRecording = true
    } catch (err) {
      console.warn('Could not save the recording', err) // the scored take is still saved
      recordingNotes.set(session.id, `failed: ${(err as Error).message}`)
    }
  }
  engine.clearTake()
  return { ok: true, session }
}

/** Why a just-saved take has no recording ('off' | 'empty' | 'failed: …'), for the report. */
export const recordingNotes = new Map<string, string>()
