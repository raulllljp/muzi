import { useSyncExternalStore } from 'react'
import { playback, type PlaybackSnapshot } from '@/audio/PlaybackEngine'

/** Coarse playback state (status, song, duration, volume). Not the position. */
export function usePlayback(): PlaybackSnapshot {
  return useSyncExternalStore(playback.subscribe, playback.getSnapshot)
}
