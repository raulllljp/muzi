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

/** The session the Report screen shows. */
let reportId: string | null = null
export const reportSelection = {
  get: (): string | null => reportId,
  set: (id: string | null): void => {
    reportId = id
  },
}

/** A section the Studio should loop when it opens (from "Practise this section"). */
let loopRequest: { songId: string; start: number; end: number } | null = null
export const studioLoopRequest = {
  take: (songId: string): { start: number; end: number } | null => {
    if (!loopRequest || loopRequest.songId !== songId) return null
    const { start, end } = loopRequest
    loopRequest = null
    return { start, end }
  },
  set: (r: { songId: string; start: number; end: number }): void => {
    loopRequest = r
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
