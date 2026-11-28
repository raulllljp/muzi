import { useEffect, useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { CheckCircle2, CircleAlert, Copy, FolderOpen, Library, Search, Upload, X } from 'lucide-react'
import type { ImportOutcome } from '@shared/ipc'
import { SUPPORTED_AUDIO_EXTENSIONS } from '@shared/ipc'
import { playback } from '@/audio/PlaybackEngine'
import { Button } from '@/components/ui/button'
import { SongDetail } from '@/components/library/SongDetail'
import { SongList } from '@/components/library/SongList'
import { useLibrary } from '@/hooks/useLibrary'
import { usePlayback } from '@/hooks/usePlayback'
import { libraryStore } from '@/state/libraryStore'
import { librarySelection } from '@/state/navigation'

const FORMATS = SUPPORTED_AUDIO_EXTENSIONS.map((f) => f.toUpperCase()).join(', ')

function ImportResult({ outcomes, onDismiss }: { outcomes: ImportOutcome[]; onDismiss: () => void }): React.JSX.Element {
  const imported = outcomes.filter((o) => o.status === 'imported').length
  const duplicates = outcomes.filter((o) => o.status === 'duplicate')
  const failed = outcomes.filter((o) => o.status === 'failed')
  return (
    <motion.div
      role="status"
      initial={{ opacity: 0, y: -6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -6 }}
      className="bg-card/80 relative rounded-lg border p-3 pr-9 text-xs backdrop-blur-md"
    >
      <button type="button" onClick={onDismiss} aria-label="Dismiss" className="text-muted-foreground hover:text-foreground absolute right-2 top-2">
        <X className="size-3.5" />
      </button>
      <div className="flex flex-wrap gap-x-4 gap-y-1 font-medium">
        {imported > 0 && (
          <span className="text-on-pitch flex items-center gap-1">
            <CheckCircle2 className="size-3.5" /> {imported} imported
          </span>
        )}
        {duplicates.length > 0 && (
          <span className="text-muted-foreground flex items-center gap-1">
            <Copy className="size-3.5" /> {duplicates.length} already in library
          </span>
        )}
        {failed.length > 0 && (
          <span className="text-destructive flex items-center gap-1">
            <CircleAlert className="size-3.5" /> {failed.length} failed
          </span>
        )}
      </div>
      {failed.length > 0 && (
        <ul className="text-muted-foreground mt-1.5 space-y-0.5">
          {failed.map((f, i) => (
            <li key={i} className="truncate">
              <span className="text-foreground">{f.fileName}</span>: {f.status === 'failed' && f.reason}
            </li>
          ))}
        </ul>
      )}
    </motion.div>
  )
}

function EmptyLibrary(): React.JSX.Element {
  return (
    <div className="flex h-full items-center justify-center pb-24">
      <div className="border-primary/30 bg-card/40 flex w-[460px] flex-col items-center gap-4 rounded-2xl border-2 border-dashed p-10 text-center backdrop-blur-md">
        <span className="bg-primary/12 ring-primary/30 flex size-14 items-center justify-center rounded-2xl ring-1">
          <Upload className="text-primary size-6" strokeWidth={1.6} />
        </span>
        <div>
          <h2 className="text-lg font-semibold">Add your first song</h2>
          <p className="text-muted-foreground mt-1 text-sm">
            Drop music files anywhere in this window, or choose them from your computer.
          </p>
        </div>
        <Button variant="primary" size="lg" onClick={() => void libraryStore.importWithDialog()}>
          <FolderOpen /> Choose files
        </Button>
        <p className="text-muted-foreground text-[11px]">{FORMATS} · solo-singer songs work best</p>
      </div>
    </div>
  )
}

export function LibraryScreen(): React.JSX.Element {
  const { songs, loaded, importing, lastImport } = useLibrary()
  const { songId: playingId, status } = usePlayback()
  const [query, setQuery] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(() => librarySelection.take())

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return songs
    return songs.filter((s) => [s.title, s.artist, s.album].some((v) => v?.toLowerCase().includes(q)))
  }, [songs, query])

  // Keep a valid selection: newly imported song, else the first song.
  useEffect(() => {
    const justImported = lastImport?.find((o) => o.status !== 'failed')
    if (justImported?.status === 'imported' || justImported?.status === 'duplicate') setSelectedId(justImported.song.id)
  }, [lastImport])
  useEffect(() => {
    if (!songs.some((s) => s.id === selectedId)) setSelectedId(songs[0]?.id ?? null)
  }, [songs, selectedId])

  // Stop playback when leaving the Library.
  useEffect(() => () => playback.pause(), [])

  // Space = play/pause, ←/→ = seek, unless typing in a field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const t = e.target as HTMLElement
      if (t.closest('input, textarea, [role="slider"], button') || e.ctrlKey || e.altKey) return
      if (e.code === 'Space') {
        e.preventDefault()
        playback.toggle()
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        playback.seek(playback.getPosition() + (e.key === 'ArrowLeft' ? -5 : 5))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    if (status === 'playing' && playingId) void window.muzi.library.markPlayed(playingId)
  }, [status, playingId])

  const selected = songs.find((s) => s.id === selectedId) ?? null

  return (
    <div className="flex h-full flex-col px-8 pt-5">
      <header className="flex items-center gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Library</h1>
        {loaded && <span className="text-muted-foreground text-sm">{songs.length} {songs.length === 1 ? 'song' : 'songs'}</span>}
        <div className="ml-auto flex items-center gap-2">
          {songs.length > 0 && (
            <label className="bg-card/60 focus-within:ring-ring flex h-8 w-64 items-center gap-2 rounded-lg border px-2.5 backdrop-blur-md focus-within:ring-1">
              <Search className="text-muted-foreground size-3.5" aria-hidden />
              <span className="sr-only">Search songs</span>
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search title, artist, album"
                className="placeholder:text-muted-foreground w-full bg-transparent text-xs outline-none"
              />
            </label>
          )}
          <Button variant="primary" onClick={() => void libraryStore.importWithDialog()} disabled={!!importing}>
            <Upload /> Import
          </Button>
        </div>
      </header>

      <div className="mt-3 space-y-2">
        {importing && (
          <div className="bg-card/70 rounded-lg border p-3 text-xs backdrop-blur-md" role="status">
            <div className="flex justify-between">
              <span className="truncate">
                Importing <span className="font-medium">{importing.fileName}</span> · {importing.stage}
              </span>
              <span className="text-muted-foreground font-mono">
                {importing.index + 1}/{importing.total}
              </span>
            </div>
            <div className="bg-muted mt-2 h-1 overflow-hidden rounded-full">
              <div
                className="h-full bg-[linear-gradient(90deg,var(--primary),var(--accent))] transition-[width]"
                style={{ width: `${((importing.index + 0.5) / importing.total) * 100}%` }}
              />
            </div>
          </div>
        )}
        <AnimatePresence>
          {lastImport && !importing && (
            <ImportResult outcomes={lastImport} onDismiss={libraryStore.dismissImportResult} />
          )}
        </AnimatePresence>
      </div>

      <div className="mt-4 min-h-0 flex-1">
        {!loaded ? null : songs.length === 0 ? (
          <EmptyLibrary />
        ) : (
          <div className="grid h-full grid-cols-[minmax(280px,380px)_1fr] gap-6">
            <div className="min-h-0 overflow-y-auto pr-1 pb-28">
              {filtered.length ? (
                <SongList songs={filtered} selectedId={selectedId} playingId={status === 'playing' ? playingId : null} onSelect={setSelectedId} />
              ) : (
                <p className="text-muted-foreground flex items-center gap-2 p-3 text-sm">
                  <Library className="size-4" /> No songs match “{query}”.
                </p>
              )}
            </div>
            <div className="min-h-0 overflow-y-auto pr-1">{selected && <SongDetail key={selected.id} song={selected} />}</div>
          </div>
        )}
      </div>
    </div>
  )
}
