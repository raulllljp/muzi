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
]
