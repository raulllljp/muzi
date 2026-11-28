import type { DatabaseSync } from 'node:sqlite'
import type { AnalysisStatus, AudioFormat, Song } from '@shared/ipc'

interface SongRow {
  id: string
  title: string
  artist: string | null
  album: string | null
  duration_sec: number
  format: string
  codec: string | null
  sample_rate: number | null
  channels: number | null
  file_size: number
  sha256: string
  original_name: string
  source_path: string
  artwork_file: string | null
  imported_at: number
  last_played_at: number | null
  analysis_status: string
}

export interface NewSong {
  id: string
  title: string
  artist: string | null
  album: string | null
  durationSec: number
  format: AudioFormat
  codec: string | null
  sampleRate: number | null
  channels: number | null
  fileSize: number
  sha256: string
  originalName: string
  sourcePath: string
  artworkFile: string | null
  importedAt: number
}

function toSong(r: SongRow): Song {
  return {
    id: r.id,
    title: r.title,
    artist: r.artist,
    album: r.album,
    durationSec: r.duration_sec,
    format: r.format as AudioFormat,
    codec: r.codec,
    sampleRate: r.sample_rate,
    channels: r.channels,
    fileSize: r.file_size,
    originalName: r.original_name,
    hasArtwork: r.artwork_file !== null,
    importedAt: r.imported_at,
    lastPlayedAt: r.last_played_at,
    analysisStatus: r.analysis_status as AnalysisStatus,
  }
}

/** All SQL for the songs table lives here. */
export class LibraryStore {
  constructor(private readonly db: DatabaseSync) {}

  list(): Song[] {
    const rows = this.db.prepare('SELECT * FROM songs ORDER BY imported_at DESC').all() as unknown as SongRow[]
    return rows.map(toSong)
  }

  get(id: string): Song | null {
    const row = this.db.prepare('SELECT * FROM songs WHERE id = ?').get(id) as SongRow | undefined
    return row ? toSong(row) : null
  }

  findByHash(sha256: string): Song | null {
    const row = this.db.prepare('SELECT * FROM songs WHERE sha256 = ?').get(sha256) as SongRow | undefined
    return row ? toSong(row) : null
  }

  /** File names (inside the song folder) for the audio copy and artwork. */
  files(id: string): { audio: string; artwork: string | null } | null {
    const row = this.db.prepare('SELECT format, artwork_file FROM songs WHERE id = ?').get(id) as
      | { format: string; artwork_file: string | null }
      | undefined
    return row ? { audio: `source.${row.format}`, artwork: row.artwork_file } : null
  }

  insert(s: NewSong): Song {
    this.db
      .prepare(
        `INSERT INTO songs (id, title, artist, album, duration_sec, format, codec, sample_rate, channels,
           file_size, sha256, original_name, source_path, artwork_file, imported_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        s.id, s.title, s.artist, s.album, s.durationSec, s.format, s.codec, s.sampleRate, s.channels,
        s.fileSize, s.sha256, s.originalName, s.sourcePath, s.artworkFile, s.importedAt,
      )
    return this.get(s.id)!
  }

  remove(id: string): boolean {
    return Number(this.db.prepare('DELETE FROM songs WHERE id = ?').run(id).changes) > 0
  }

  markPlayed(id: string, at = Date.now()): void {
    this.db.prepare('UPDATE songs SET last_played_at = ? WHERE id = ?').run(at, id)
  }
}
