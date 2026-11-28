import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { migrations } from './migrations'

/**
 * Opens (or creates) the Muzi database and applies pending migrations.
 * Uses Node's built-in SQLite, so there is no native module to compile or ship.
 */
export function openDatabase(dataDir: string, filename = 'muzi.db'): DatabaseSync {
  const db = new DatabaseSync(filename === ':memory:' ? ':memory:' : join(dataDir, filename))
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;')
  migrate(db)
  return db
}

/** Runs every migration newer than the database's `user_version`, each in a transaction. */
export function migrate(db: DatabaseSync): void {
  const row = db.prepare('PRAGMA user_version').get() as { user_version: number }
  let version = row.user_version
  for (const m of migrations) {
    if (m.version <= version) continue
    db.exec('BEGIN')
    try {
      db.exec(m.sql)
      db.exec(`PRAGMA user_version = ${m.version}`)
      db.exec('COMMIT')
      version = m.version
    } catch (err) {
      db.exec('ROLLBACK')
      throw new Error(`Database migration ${m.version} (${m.name}) failed: ${String(err)}`)
    }
  }
}

export function sqliteVersion(db: DatabaseSync): string {
  return (db.prepare('SELECT sqlite_version() AS v').get() as { v: string }).v
}
