import type { ImportOutcome, ImportProgress, Song } from '@shared/ipc'

export interface LibrarySnapshot {
  songs: Song[]
  loaded: boolean
  importing: ImportProgress | null
  lastImport: ImportOutcome[] | null
}

/**
 * App-wide library state, shared by the Library screen and the window-level
 * drag-and-drop handler. Main is the source of truth; we re-list on change.
 */
class LibraryStoreClient {
  private snap: LibrarySnapshot = { songs: [], loaded: false, importing: null, lastImport: null }
  private listeners = new Set<() => void>()
  private started = false

  subscribe = (fn: () => void): (() => void) => {
    this.start()
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  getSnapshot = (): LibrarySnapshot => this.snap

  private set(patch: Partial<LibrarySnapshot>): void {
    this.snap = { ...this.snap, ...patch }
    for (const fn of this.listeners) fn()
  }

  private start(): void {
    if (this.started) return
    this.started = true
    void this.refresh()
    window.muzi.library.onChanged(() => void this.refresh())
    window.muzi.library.onImportProgress((p) => this.set({ importing: p.stage === 'done' ? null : p }))
  }

  async refresh(): Promise<void> {
    this.set({ songs: await window.muzi.library.list(), loaded: true })
  }

  private finish(outcomes: ImportOutcome[]): ImportOutcome[] {
    this.set({ importing: null, lastImport: outcomes.length ? outcomes : this.snap.lastImport })
    return outcomes
  }

  importWithDialog = async (): Promise<ImportOutcome[]> => this.finish(await window.muzi.library.importWithDialog())

  importPaths = async (paths: string[]): Promise<ImportOutcome[]> => {
    if (!paths.length) return []
    return this.finish(await window.muzi.library.importPaths(paths))
  }

  remove = async (id: string): Promise<void> => {
    await window.muzi.library.remove(id)
  }

  dismissImportResult = (): void => this.set({ lastImport: null })
}

export const libraryStore = new LibraryStoreClient()
