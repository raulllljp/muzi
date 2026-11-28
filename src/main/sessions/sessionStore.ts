import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import type { DatabaseSync } from 'node:sqlite'
import type { SessionDetail, SessionSaveRequest, SessionSummary, SessionTake } from '@shared/ipc'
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
}

const toSummary = (r: Row): SessionSummary => ({
  id: r.id, songId: r.song_id, songTitle: r.title, startedAt: r.started_at, endedAt: r.ended_at,
  overall: r.overall, pitch: r.pitch, timing: r.timing, coverage: r.coverage, scoredSec: r.scored_sec,
})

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
  ) {}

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
    const sql = `SELECT s.id, s.song_id, songs.title, s.started_at, s.ended_at, s.overall, s.pitch, s.timing, s.coverage, s.scored_sec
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
    return { ...toSummary(r), result: JSON.parse(r.result_json!), settings: JSON.parse(r.settings_json!) }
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
    this.db.prepare('DELETE FROM sessions WHERE id = ?').run(id)
    await rm(this.takeFile(r.song_id, id), { force: true })
  }
}
