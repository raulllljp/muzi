import { join, resolve, sep } from 'node:path'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export function isSongId(id: unknown): id is string {
  return typeof id === 'string' && UUID_RE.test(id)
}

/**
 * Library layout (inside %APPDATA%/Muzi):
 *   library/<songId>/source.<ext>   copy of the imported file
 *   library/<songId>/cover.<ext>    embedded artwork, if any
 *   library/<songId>/analysis/...   stems and pitch data (Phase 3)
 */
export class LibraryPaths {
  readonly root: string

  constructor(dataDir: string) {
    this.root = resolve(dataDir, 'library')
  }

  songDir(songId: string): string {
    if (!isSongId(songId)) throw new Error('Invalid song id')
    return join(this.root, songId)
  }

  /** Resolves a file inside a song's folder, refusing anything that escapes it. */
  songFile(songId: string, fileName: string): string {
    const dir = this.songDir(songId)
    const full = resolve(dir, fileName)
    if (!full.startsWith(dir + sep)) throw new Error('Path escapes song folder')
    return full
  }
}
