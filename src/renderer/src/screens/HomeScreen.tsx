import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion } from 'motion/react'
import { ArrowRight, Clock, Flame, Library, Mic, Music2, Sparkles, Trophy, Upload } from 'lucide-react'
import type { SessionSummary, Song } from '@shared/ipc'
import { studio } from '@/audio/studio/StudioEngine'
import { Artwork } from '@/components/library/Artwork'
import { Button } from '@/components/ui/button'
import { CoverflowCarousel, type CoverflowSlide } from '@/components/ui/coverflow-carousel'
import { InteractiveGrid } from '@/components/ui/interactive-grid'
import { NumberTicker } from '@/components/ui/number-ticker'
import { VoiceOrb, type OrbMode } from '@/components/ui/voice-orb'
import { useLibrary } from '@/hooks/useLibrary'
import { midiToName } from '@/lib/notes'
import { libraryStore } from '@/state/libraryStore'
import { librarySelection, navigation, studioSelection } from '@/state/navigation'

const WEEK_MS = 7 * 24 * 3600 * 1000

function greeting(): string {
  const h = new Date().getHours()
  return h < 5 ? 'Late-night practice' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}

const practise = (songId: string): void => {
  studioSelection.set(songId)
  navigation.go('studio')
}

/**
 * Warm-up: the 21st.dev Voice Orb driven by your real microphone. Tap to start;
 * the orb follows your voice level and the line below shows the note you sing.
 */
function WarmUp(): React.JSX.Element {
  const [mode, setMode] = useState<OrbMode>('idle')
  const [error, setError] = useState<string | null>(null)
  const statusRef = useRef<HTMLParagraphElement>(null)
  const on = mode !== 'idle'

  const toggle = useCallback(async () => {
    if (on) {
      studio.stopMic()
      setMode('idle')
      return
    }
    setError(null)
    await studio.startMic(await window.muzi.settings.get('studio.inputDeviceId'))
    const snap = studio.getSnapshot()
    if (snap.mic === 'on') setMode('listening')
    else setError(snap.micError)
  }, [on])

  // Leaving Home releases the microphone
  useEffect(() => () => studio.stopMic(), [])

  // Per-frame: note readout (DOM write) and listening ↔ singing (state only on change)
  useEffect(() => {
    if (!on) return
    let raf = 0
    let last: OrbMode = 'listening'
    const tick = (): void => {
      raf = requestAnimationFrame(tick)
      const l = studio.live
      const singing = performance.now() - l.lastVoiceAt < 200 && Number.isFinite(l.rawUserMidi)
      const next: OrbMode = singing ? 'singing' : 'listening'
      if (next !== last) {
        last = next
        setMode(next)
      }
      const text = singing ? `You're singing ${midiToName(l.rawUserMidi)} · ${Math.round(440 * 2 ** ((l.rawUserMidi - 69) / 12))} Hz` : 'Sing any comfortable note…'
      if (statusRef.current && statusRef.current.textContent !== text) statusRef.current.textContent = text
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [on])

  // Voice level → 0..1 (−60 dBFS … −10 dBFS)
  const getLevel = useCallback(() => {
    const db = 20 * Math.log10(Math.max(studio.live.level, 1e-5))
    return Math.min(1, Math.max(0, (db + 60) / 50))
  }, [])

  return (
    <section className="bg-card/40 flex flex-col items-center justify-center rounded-2xl border px-6 py-8 backdrop-blur-md" aria-label="Warm-up">
      <p className="text-muted-foreground mb-2 text-[11px] uppercase tracking-[0.16em]">Warm-up</p>
      <VoiceOrb
        mode={mode}
        getLevel={getLevel}
        onToggle={() => void toggle()}
        label={mode === 'idle' ? 'Tap the orb to warm up' : mode === 'singing' ? 'Nice, keep going' : 'Listening'}
        hint={mode === 'idle' ? 'Your microphone is off.' : 'Sing any comfortable note…'}
        statusRef={statusRef}
      />
      {error && <p className="text-destructive mt-3 max-w-sm text-center text-xs">{error}</p>}
    </section>
  )
}

function Stat({ icon: Icon, label, value, decimals, suffix, hint }: { icon: typeof Mic; label: string; value: number; decimals?: number; suffix?: string; hint: string }): React.JSX.Element {
  return (
    <div className="bg-card/60 flex flex-col justify-between rounded-2xl border p-4 backdrop-blur-md" title={hint}>
      <div className="text-muted-foreground flex items-center gap-1.5 text-[11px] uppercase tracking-[0.14em]">
        <Icon className="size-3.5" /> {label}
      </div>
      <div className="mt-3 font-mono text-3xl font-semibold tabular-nums">
        <NumberTicker value={value} decimals={decimals} />
        {suffix && <span className="text-muted-foreground ml-1 text-sm font-normal">{suffix}</span>}
      </div>
    </div>
  )
}

function QuickStart({ songs, sessions }: { songs: Song[]; sessions: SessionSummary[] }): React.JSX.Element {
  const last = sessions[0]
  const lastSong = last ? songs.find((s) => s.id === last.songId && s.analysisStatus === 'done') : undefined
  const readySong = lastSong ?? songs.find((s) => s.analysisStatus === 'done')
  const bestForSong = readySong ? Math.max(0, ...sessions.filter((s) => s.songId === readySong.id).map((s) => s.overall)) : 0

  if (!songs.length) {
    return (
      <div className="from-primary/25 to-accent/10 relative overflow-hidden rounded-2xl border bg-gradient-to-br p-5">
        <p className="text-muted-foreground text-[11px] uppercase tracking-[0.16em]">Get started</p>
        <h2 className="mt-1 text-xl font-semibold">Import your first song</h2>
        <p className="text-muted-foreground mt-1 text-sm">Drop an MP3, WAV, FLAC or M4A anywhere in this window, or choose files.</p>
        <Button variant="primary" className="mt-4" onClick={() => void libraryStore.importWithDialog().then(() => navigation.go('library'))}>
          <Upload /> Choose files
        </Button>
      </div>
    )
  }
  if (!readySong) {
    return (
      <div className="from-primary/25 to-accent/10 relative overflow-hidden rounded-2xl border bg-gradient-to-br p-5">
        <p className="text-muted-foreground text-[11px] uppercase tracking-[0.16em]">Next step</p>
        <h2 className="mt-1 text-xl font-semibold">Analyse a song to start singing</h2>
        <p className="text-muted-foreground mt-1 text-sm">Muzi needs to learn the singer's melody first. It takes about a minute per song.</p>
        <Button variant="primary" className="mt-4" onClick={() => navigation.go('library')}>
          <Library /> Open Library
        </Button>
      </div>
    )
  }
  return (
    <motion.button
      type="button"
      onClick={() => practise(readySong.id)}
      whileHover={{ y: -2 }}
      className="group from-primary/30 to-accent/15 relative flex w-full items-center gap-4 overflow-hidden rounded-2xl border bg-gradient-to-br p-5 text-left"
      data-testid="quick-start"
    >
      <Artwork song={readySong} className="size-20 rounded-xl shadow-lg" />
      <div className="min-w-0 flex-1">
        <p className="text-muted-foreground text-[11px] uppercase tracking-[0.16em]">{lastSong ? 'Continue practising' : 'Ready to sing'}</p>
        <h2 className="mt-0.5 truncate text-xl font-semibold">{readySong.title}</h2>
        <p className="text-muted-foreground mt-0.5 truncate text-sm">
          {last && lastSong ? `Last score ${last.overall}` : readySong.artist ?? 'Analysed and ready'}
          {bestForSong > 0 && ` · best ${bestForSong}`}
        </p>
      </div>
      <span className="bg-primary text-primary-foreground flex items-center gap-1.5 rounded-full px-4 py-2 text-sm font-medium shadow-[0_0_24px_-6px_var(--primary)] transition-transform group-hover:translate-x-0.5">
        <Mic className="size-4" /> Practise <ArrowRight className="size-4" />
      </span>
    </motion.button>
  )
}

const statusText = (s: Song): string =>
  s.analysisStatus === 'done' ? 'Ready to sing' : s.analysisStatus === 'running' || s.analysisStatus === 'queued' ? 'Analysing…' : 'Needs analysis'

/** Recent songs as a 21st.dev Coverflow of your album art. Centre cover: click or Enter to open. */
function RecentSongs({ songs, sessions }: { songs: Song[]; sessions: SessionSummary[] }): React.JSX.Element | null {
  const recent = useMemo(() => [...songs].sort((a, b) => (b.lastPlayedAt ?? b.importedAt) - (a.lastPlayedAt ?? a.importedAt)).slice(0, 12), [songs])
  const slides = useMemo<CoverflowSlide[]>(
    () =>
      recent.map((s) => {
        const best = sessions.filter((x) => x.songId === s.id).reduce((b, x) => Math.max(b, x.overall), 0)
        return {
          id: s.id,
          cover: <Artwork song={s} className="size-full rounded-none" />,
          title: s.title,
          subtitle: s.artist ?? 'Unknown artist',
          meta: [{ label: 'Status', value: statusText(s) }, ...(best ? [{ label: 'Best', value: String(best) }] : [])],
        }
      }),
    [recent, sessions],
  )
  if (!recent.length) return null
  const open = (index: number): void => {
    const s = recent[index]
    if (!s) return
    if (s.analysisStatus === 'done') practise(s.id)
    else {
      librarySelection.set(s.id)
      navigation.go('library')
    }
  }
  return (
    <section aria-label="Recent songs" className="bg-card/30 rounded-2xl border px-4 pt-3 pb-4 backdrop-blur-md">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold">Recent songs</h2>
        <button type="button" className="text-muted-foreground hover:text-foreground text-xs" onClick={() => navigation.go('library')}>
          All songs →
        </button>
      </div>
      <CoverflowCarousel
        slides={slides}
        cardWidth="clamp(130px, 14vw, 190px)"
        showCaption
        showNavigation={slides.length > 1}
        label="Recent songs"
        onActivate={open}
        actionHint="Click the centre cover or press Enter to open"
      />
    </section>
  )
}

export function HomeScreen(): React.JSX.Element {
  const { songs } = useLibrary()
  const [sessions, setSessions] = useState<SessionSummary[]>([])
  useEffect(() => void window.muzi.sessions.list().then(setSessions), [])

  const weekAgo = Date.now() - WEEK_MS
  const week = sessions.filter((s) => s.startedAt >= weekAgo)
  const minutes = week.reduce((m, s) => m + Math.max(0, s.endedAt - s.startedAt) / 60000, 0)
  const best = sessions.reduce((b, s) => Math.max(b, s.overall), 0)
  const ready = songs.filter((s) => s.analysisStatus === 'done').length

  return (
    <div className="h-full overflow-y-auto px-8 pt-6 pb-36">
      <div className="mx-auto max-w-6xl space-y-6">
        <header>
          <p className="text-muted-foreground text-sm">{new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}</p>
          <h1 className="text-3xl font-semibold tracking-tight">{greeting()}</h1>
        </header>

        <div className="grid grid-cols-[minmax(320px,1fr)_1.25fr] gap-5">
          <WarmUp />
          <div className="flex flex-col gap-4">
            <QuickStart songs={songs} sessions={sessions} />
            <div className="relative grid flex-1 grid-cols-2 gap-3" data-testid="home-stats">
              {/* 21st.dev Interactive Grid: cells glow in Muzi violet under the pointer */}
              <InteractiveGrid cellSize={28} className="text-primary z-10 rounded-2xl [mask-image:radial-gradient(70%_70%_at_50%_50%,white,transparent)]" />
              <Stat icon={Flame} label="Takes this week" value={week.length} hint="Scored takes in the last 7 days" />
              <Stat icon={Clock} label="Practice this week" value={minutes} decimals={minutes < 10 ? 1 : 0} suffix="min" hint="Time spent on scored takes in the last 7 days" />
              <Stat icon={Trophy} label="Best score" value={best} hint="Your highest Melody Match score so far" />
              <Stat icon={Music2} label="Songs ready" value={ready} suffix={`of ${songs.length}`} hint="Analysed songs you can sing in the Studio" />
            </div>
          </div>
        </div>

        <RecentSongs songs={songs} sessions={sessions} />

        {!sessions.length && songs.length > 0 && (
          <p className="text-muted-foreground flex items-center gap-1.5 text-xs">
            <Sparkles className="size-3.5" /> Tip: sing a full song in the Studio to get your first Melody Match score.
          </p>
        )}
      </div>
    </div>
  )
}
