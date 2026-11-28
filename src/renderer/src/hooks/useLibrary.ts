import { useSyncExternalStore } from 'react'
import { libraryStore, type LibrarySnapshot } from '@/state/libraryStore'

/** Song list and import status. Actions live on `libraryStore`. */
export function useLibrary(): LibrarySnapshot {
  return useSyncExternalStore(libraryStore.subscribe, libraryStore.getSnapshot)
}
