import { useEffect, useState } from 'react'
import { Sparkles, Trash2 } from 'lucide-react'
import type { Song } from '@shared/ipc'
import { playback } from '@/audio/PlaybackEngine'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { libraryStore } from '@/state/libraryStore'
import { formatBytes, formatDate } from '@/lib/format'
import { Artwork } from './Artwork'
import { Transport } from './Transport'
import { Waveform } from './Waveform'

export function SongDetail({ song }: { song: Song }): React.JSX.Element {
  const [confirmRemove, setConfirmRemove] = useState(false)

  // Load the song's audio when it's selected.
  useEffect(() => {
    void playback.load(song.id)
  }, [song.id])

  const details: [string, string][] = [
    ['Format', [song.format.toUpperCase(), song.codec].filter(Boolean).join(' · ')],
    ['Sample rate', song.sampleRate ? `${(song.sampleRate / 1000).toFixed(1)} kHz` : '—'],
    ['Channels', song.channels === 1 ? 'Mono' : song.channels === 2 ? 'Stereo' : String(song.channels ?? '—')],
    ['Size', formatBytes(song.fileSize)],
    ['Imported', formatDate(song.importedAt)],
    ['File', song.originalName],
  ]

  return (
    <div className="flex h-full flex-col gap-5">
      <div className="flex items-end gap-5">
        <Artwork song={song} className="size-36 rounded-xl shadow-[0_20px_50px_-15px_oklch(0_0_0/0.6)]" />
        <div className="min-w-0 pb-1">
          <p className="text-muted-foreground text-[11px] font-medium uppercase tracking-[0.14em]">Song</p>
          <h2 className="mt-1 line-clamp-2 text-2xl font-semibold tracking-tight">{song.title}</h2>
          <p className="text-muted-foreground mt-1 truncate text-sm">
            {[song.artist, song.album].filter(Boolean).join(' · ') || 'Unknown artist'}
          </p>
        </div>
      </div>

      <div className="bg-card/60 space-y-3 rounded-xl border p-4 backdrop-blur-md">
        <Waveform songId={song.id} />
        <Transport />
      </div>

      <div className="bg-card/60 rounded-xl border p-4 backdrop-blur-md">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold">Vocal analysis</h3>
            <p className="text-muted-foreground mt-0.5 text-xs">
              Separates the singer's voice and extracts their pitch so you can practise in the Studio.
            </p>
          </div>
          <Button variant="primary" disabled title="Arrives in Phase 3">
            <Sparkles /> Analyse
          </Button>
        </div>
        <p className="text-accent mt-2 font-mono text-[10px] uppercase tracking-[0.14em]">Coming in Phase 3</p>
      </div>

      <dl className="grid grid-cols-[100px_1fr] gap-y-1.5 px-1 text-xs">
        {details.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="truncate select-text">{v}</dd>
          </div>
        ))}
      </dl>

      <div className="mt-auto flex justify-end pb-24">
        <Button variant="ghost" onClick={() => setConfirmRemove(true)}>
          <Trash2 /> Remove from library
        </Button>
      </div>

      <ConfirmDialog
        open={confirmRemove}
        title={`Remove “${song.title}”?`}
        confirmLabel="Remove"
        destructive
        onCancel={() => setConfirmRemove(false)}
        onConfirm={() => {
          setConfirmRemove(false)
          playback.unload()
          void libraryStore.remove(song.id)
        }}
      >
        Muzi's copy of this song and any analysis will be deleted. Your original file is not affected.
      </ConfirmDialog>
    </div>
  )
}
