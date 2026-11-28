import type { ScreenId } from '@/app/screens'

type Listener = (screen: ScreenId) => void
const listeners = new Set<Listener>()

/** Lets any screen ask the app shell to navigate (e.g. Library → Studio). */
export const navigation = {
  go(screen: ScreenId): void {
    for (const l of listeners) l(screen)
  },
  onGo(fn: Listener): () => void {
    listeners.add(fn)
    return () => listeners.delete(fn)
  },
}

/** The song the Studio should open with. */
let studioSongId: string | null = null
export const studioSelection = {
  get: (): string | null => studioSongId,
  set: (id: string | null): void => {
    studioSongId = id
  },
}
