import type { AnalysisStatus, Song } from '@shared/ipc'
import { formatTime } from '@/lib/format'
import { cn } from '@/lib/utils'
import { Artwork } from './Artwork'

const ANALYSIS_LABEL: Record<AnalysisStatus, string> = {
  none: 'Not analysed',
  queued: 'Queued',
  running: 'Analysing',
  done: 'Ready',
  failed: 'Analysis failed',
}

export function SongList({
  songs,
  selectedId,
  playingId,
  onSelect,
}: {
  songs: Song[]
  selectedId: string | null
  playingId: string | null
  onSelect: (id: string) => void
}): React.JSX.Element {
  return (
    <ul role="listbox" aria-label="Songs" className="space-y-1">
      {songs.map((s) => {
        const selected = s.id === selectedId
        return (
          <li key={s.id} role="option" aria-selected={selected}>
            <button
              type="button"
              onClick={() => onSelect(s.id)}
              className={cn(
                'group flex w-full items-center gap-3 rounded-lg p-2 text-left transition-colors',
                selected ? 'bg-primary/14 ring-1 ring-primary/35' : 'hover:bg-secondary/70',
              )}
            >
              <Artwork song={s} className="size-11" />
              <div className="min-w-0 flex-1">
                <div className={cn('truncate text-sm font-medium', playingId === s.id && 'text-primary')}>{s.title}</div>
                <div className="text-muted-foreground truncate text-xs">
                  {[s.artist, s.album].filter(Boolean).join(' · ') || 'Unknown artist'}
                </div>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1">
                <span className="text-muted-foreground font-mono text-xs tabular-nums">{formatTime(s.durationSec)}</span>
                <span
                  className={cn(
                    'rounded px-1.5 py-px text-[10px]',
                    s.analysisStatus === 'done' ? 'bg-on-pitch/15 text-on-pitch' : 'bg-muted text-muted-foreground',
                  )}
                >
                  {ANALYSIS_LABEL[s.analysisStatus]}
                </span>
              </div>
            </button>
          </li>
        )
      })}
    </ul>
  )
}
