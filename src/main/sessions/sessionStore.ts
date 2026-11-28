import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import type { DatabaseSync } from 'node:sqlite'
import type { RecordingInfo, RecordingUpload, SessionDetail, SessionSaveRequest, SessionSummary, SessionTake } from '@shared/ipc'
import type { LibraryPaths } from '../library/paths'

interface Row {
  id: string
  song_id: string
  title: string
  started_at: number
  ended_at: number
  overall: number
  pitch: number
  timing: number
  coverage: number
  scored_sec: number
  result_json?: string
  settings_json?: string
  recording_json?: string | null
}

const toSummary = (r: Row): SessionSummary => ({
  id: r.id, songId: r.song_id, songTitle: r.title, startedAt: r.started_at, endedAt: r.ended_at,
  overall: r.overall, pitch: r.pitch, timing: r.timing, coverage: r.coverage, scoredSec: r.scored_sec,
  hasRecording: !!r.recording_json,
})

const MAX_RECORDING_BYTES = 80 * 1024 * 1024 // ~29 min of 24 kHz 16-bit mono

/** Minimal 16-bit mono PCM WAV file. */
export function wavFile(pcm: Uint8Array, sampleRate: number): Buffer {
  const h = Buffer.alloc(44)
  h.write('RIFF', 0, 'latin1')
  h.writeUInt32LE(36 + pcm.byteLength, 4)
  h.write('WAVEfmt ', 8, 'latin1')
  h.writeUInt32LE(16, 16)
  h.writeUInt16LE(1, 20) // PCM
  h.writeUInt16LE(1, 22) // mono
  h.writeUInt32LE(sampleRate, 24)
  h.writeUInt32LE(sampleRate * 2, 28)
  h.writeUInt16LE(2, 32)
  h.writeUInt16LE(16, 34)
  h.write('data', 36, 'latin1')
  h.writeUInt32LE(pcm.byteLength, 40)
  return Buffer.concat([h, Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength)])
}

/** Compresses a WAV to another file; returns its size and sample rate. Provided by the engine. */
export type Compressor = (wavPath: string, outPath: string) => Promise<{ bytes: number; sampleRate: number }>

const finite = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi

/** Validates a save request from the renderer (shape, ranges, sizes). */
export function validateSave(req: unknown): asserts req is SessionSaveRequest {
  const r = req as SessionSaveRequest
  const t = r?.take
  const ok =
    !!r && typeof r.songId === 'string' &&
    finite(r.startedAt, 0, 1e14) && finite(r.endedAt, r.startedAt, 1e14) &&
    !!r.result && r.result.ok === true && finite(r.result.overall, 0, 100) &&
    finite(r.result.pitch, 0, 1) && finite(r.result.timing, 0, 1) && finite(r.result.coverage, 0, 1) && finite(r.result.scoredSec, 0, 36_000) &&
    Array.isArray(r.result.phrases) && r.result.phrases.length <= 5000 &&
    !!r.settings && finite(r.settings.latencyMs, -1, 1000) && typeof r.settings.octaveFree === 'boolean' &&
    (r.settings.speedPct === undefined || finite(r.settings.speedPct, 50, 100)) &&
    (r.settings.semitones === undefined || (Number.isInteger(r.settings.semitones) && Math.abs(r.settings.semitones) <= 12)) &&
    !!t && finite(t.hopSec, 0.001, 1) && finite(t.startFrame, 0, 1e7) &&
    Array.isArray(t.midi) && Array.isArray(t.attempted) && t.midi.length === t.attempted.length && t.midi.length <= 400_000 &&
    t.midi.every((m) => m === null || finite(m, 0, 140))
  if (!ok) throw new Error('Invalid session data')
}

/** Practice sessions: summary rows in SQLite, the sung pitch line in a JSON file next to the song. */
export class SessionStore {
  constructor(
    private readonly db: DatabaseSync,
    private readonly paths: LibraryPaths,
    private readonly compress?: Compressor,
  ) {}

  private songOf(id: string): string | null {
    const r = this.db.prepare('SELECT song_id FROM sessions WHERE id = ?').get(id) as { song_id: string } | undefined
    return r?.song_id ?? null
  }

  private recordingOf(id: string): RecordingInfo | null {
    const r = this.db.prepare('SELECT recording_json FROM sessions WHERE id = ?').get(id) as { recording_json: string | null } | undefined
    return r?.recording_json ? (JSON.parse(r.recording_json) as RecordingInfo) : null
  }

  /** Absolute path of a session's recording, for the media protocol (null if none). */
  recordingPath(songId: string, id: string): string | null {
    if (this.songOf(id) !== songId) return null
    const rec = this.recordingOf(id)
    return rec ? this.paths.songFile(songId, `sessions/${rec.file}`) : null
  }

  /**
   * Saves a take's voice (16-bit mono PCM) next to the take: written as WAV,
   * then compressed to Ogg/Opus by the engine (the WAV is kept if that fails).
   */
  async saveRecording(id: string, up: RecordingUpload): Promise<RecordingInfo> {
    const songId = this.songOf(id)
    if (!songId) throw new Error('Session not found')
    const ok =
      up && up.pcm instanceof ArrayBuffer && up.pcm.byteLength > 0 && up.pcm.byteLength <= MAX_RECORDING_BYTES && up.pcm.byteLength % 2 === 0 &&
      Number.isInteger(up.sampleRate) && up.sampleRate >= 8000 && up.sampleRate <= 48000 &&
      Number.isInteger(up.startSample) && up.startSample >= 0 && up.startSample < 48000 * 3600
    if (!ok) throw new Error('Invalid recording')

    const wavName = `${id}.voice.wav`
    const wavPath = this.paths.songFile(songId, `sessions/${wavName}`)
    await mkdir(this.paths.songFile(songId, 'sessions'), { recursive: true })
    await writeFile(wavPath, wavFile(new Uint8Array(up.pcm), up.sampleRate))
    const seconds = up.pcm.byteLength / 2 / up.sampleRate

    let info: RecordingInfo = { file: wavName, format: 'wav', sampleRate: up.sampleRate, startSample: up.startSample, seconds, bytes: up.pcm.byteLength + 44 }
    if (this.compress) {
      const oggName = `${id}.voice.ogg`
      try {
        const r = await this.compress(wavPath, this.paths.songFile(songId, `sessions/${oggName}`))
        // Opus may resample; keep the timeline position in the stored rate's samples
        info = { ...info, file: oggName, format: 'opus', bytes: r.bytes, sampleRate: r.sampleRate, startSample: Math.round((up.startSample / up.sampleRate) * r.sampleRate) }
        await rm(wavPath, { force: true })
      } catch (err) {
        console.warn('[sessions] recording compression failed, keeping WAV:', err)
      }
    }
    this.db.prepare('UPDATE sessions SET recording_json = ? WHERE id = ?').run(JSON.stringify(info), id)
    return info
  }

  recordingStats(): { count: number; bytes: number } {
    const rows = this.db.prepare('SELECT recording_json FROM sessions WHERE recording_json IS NOT NULL').all() as { recording_json: string }[]
    return { count: rows.length, bytes: rows.reduce((s, r) => s + (JSON.parse(r.recording_json) as RecordingInfo).bytes, 0) }
  }

  /** Deletes every voice recording but keeps the scores and pitch lines. */
  async deleteAllRecordings(): Promise<number> {
    const rows = this.db.prepare('SELECT id, song_id, recording_json FROM sessions WHERE recording_json IS NOT NULL').all() as {
      id: string
      song_id: string
      recording_json: string
    }[]
    for (const r of rows) {
      const rec = JSON.parse(r.recording_json) as RecordingInfo
      await rm(this.paths.songFile(r.song_id, `sessions/${rec.file}`), { force: true })
      this.db.prepare('UPDATE sessions SET recording_json = NULL WHERE id = ?').run(r.id)
    }
    return rows.length
  }

  private takeFile(songId: string, id: string): string {
    return this.paths.songFile(songId, `sessions/${id}.json`)
  }

  async save(req: SessionSaveRequest): Promise<SessionSummary> {
    const id = randomUUID()
    const file = this.takeFile(req.songId, id)
    await mkdir(this.paths.songFile(req.songId, 'sessions'), { recursive: true })
    await writeFile(file, JSON.stringify(req.take))
    try {
      const { result: r, settings } = req
      this.db
        .prepare(
          `INSERT INTO sessions (id, song_id, started_at, ended_at, overall, pitch, timing, coverage, scored_sec, result_json, settings_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(id, req.songId, req.startedAt, req.endedAt, Math.round(r.overall), r.pitch, r.timing, r.coverage, r.scoredSec, JSON.stringify(r), JSON.stringify(settings))
    } catch (err) {
      await rm(file, { force: true })
      throw err
    }
    return this.list(req.songId).find((s) => s.id === id)!
  }

  list(songId?: string): SessionSummary[] {
    const sql = `SELECT s.id, s.song_id, songs.title, s.started_at, s.ended_at, s.overall, s.pitch, s.timing, s.coverage, s.scored_sec, s.recording_json
                 FROM sessions s JOIN songs ON songs.id = s.song_id ${songId ? 'WHERE s.song_id = ?' : ''}
                 ORDER BY s.started_at DESC LIMIT 500`
    const rows = (songId ? this.db.prepare(sql).all(songId) : this.db.prepare(sql).all()) as unknown as Row[]
    return rows.map(toSummary)
  }

  get(id: string): SessionDetail | null {
    const r = this.db
      .prepare(`SELECT s.*, songs.title FROM sessions s JOIN songs ON songs.id = s.song_id WHERE s.id = ?`)
      .get(id) as Row | undefined
    if (!r) return null
    return {
      ...toSummary(r),
      result: JSON.parse(r.result_json!),
      settings: JSON.parse(r.settings_json!),
      recording: r.recording_json ? (JSON.parse(r.recording_json) as RecordingInfo) : null,
    }
  }

  async take(id: string): Promise<SessionTake | null> {
    const r = this.db.prepare('SELECT song_id FROM sessions WHERE id = ?').get(id) as { song_id: string } | undefined
    if (!r) return null
    try {
      return JSON.parse(await readFile(this.takeFile(r.song_id, id), 'utf8')) as SessionTake
    } catch {
      return null
    }
  }

  async remove(id: string): Promise<void> {
    const r = this.db.prepare('SELECT song_id FROM sessions WHERE id = ?').get(id) as { song_id: string } | undefined
    if (!r) return
    const rec = this.recordingOf(id)
    this.db.prepare('DELETE FROM sessions WHERE id = ?').run(id)
    await rm(this.takeFile(r.song_id, id), { force: true })
    if (rec) await rm(this.paths.songFile(r.song_id, `sessions/${rec.file}`), { force: true })
  }
}
