export interface Migration {
  version: number
  name: string
  sql: string
}

/**
 * Ordered schema migrations. Never edit a migration that has shipped; add a new one.
 * Song, session and score tables arrive in their own phases.
 */
export const migrations: Migration[] = [
  {
    version: 1,
    name: 'settings',
    sql: `
      CREATE TABLE settings (
        key        TEXT PRIMARY KEY,
        value      TEXT NOT NULL,          -- JSON-encoded
        updated_at INTEGER NOT NULL        -- unix ms
      );
    `,
  },
  {
    version: 2,
    name: 'songs',
    sql: `
      CREATE TABLE songs (
        id              TEXT PRIMARY KEY,               -- uuid; also the library folder name
        title           TEXT NOT NULL,
        artist          TEXT,
        album           TEXT,
        duration_sec    REAL NOT NULL,
        format          TEXT NOT NULL,                  -- file extension: mp3 | wav | flac | m4a
        codec           TEXT,
        sample_rate     INTEGER,
        channels        INTEGER,
        file_size       INTEGER NOT NULL,
        sha256          TEXT NOT NULL UNIQUE,           -- duplicate detection + analysis cache key
        original_name   TEXT NOT NULL,
        source_path     TEXT NOT NULL,                  -- where it was imported from (informational)
        artwork_file    TEXT,                           -- e.g. cover.jpg, inside the song folder
        imported_at     INTEGER NOT NULL,
        last_played_at  INTEGER,
        analysis_status TEXT NOT NULL DEFAULT 'none'
          CHECK (analysis_status IN ('none', 'queued', 'running', 'done', 'failed'))
      );
      CREATE INDEX songs_imported_at ON songs (imported_at DESC);
    `,
  },
  {
    version: 3,
    name: 'song analysis',
    sql: `
      ALTER TABLE songs ADD COLUMN analysis_error TEXT;
      CREATE TABLE song_analysis (
        song_id          TEXT PRIMARY KEY REFERENCES songs(id) ON DELETE CASCADE,
        separator        TEXT NOT NULL,
        pipeline_version INTEGER NOT NULL,
        summary_json     TEXT NOT NULL,       -- AnalysisSummary from the engine
        created_at       INTEGER NOT NULL
      );
    `,
  },
]
