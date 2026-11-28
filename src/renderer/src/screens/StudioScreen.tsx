import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { variantKey } from '@shared/ipc'
import { SpeedKeyControls, type Preparing } from '@/components/studio/SpeedKeyControls'
import { pitchClassName } from '@/lib/notes'
import { AnimatePresence, motion } from 'motion/react'
import { AlertTriangle, ArrowLeft, Flag, Library, Settings2, X } from 'lucide-react'
import { studio } from '@/audio/studio/StudioEngine'
import { finishTake } from '@/audio/studio/finishTake'
import { playback } from '@/audio/PlaybackEngine'
import { Button } from '@/components/ui/button'
import { CalibrationDialog } from '@/components/studio/CalibrationDialog'
import { LiveReadout } from '@/components/studio/LiveReadout'
import { MicCheckDialog } from '@/components/studio/MicCheckDialog'
import { PitchGraph } from '@/components/studio/PitchGraph'
import { StudioSettings, type StudioPrefs } from '@/components/studio/StudioSettings'
import { StudioTransport } from '@/components/studio/StudioTransport'
import { useLibrary } from '@/hooks/useLibrary'
import { navigation, reportSelection, studioLoopRequest, studioSelection } from '@/state/navigation'

const DEFAULT_PREFS: StudioPrefs = { inputDeviceId: '', outputDeviceId: '', latencyMs: -1, latencyOutputLabel: '', octaveFree: true, notation: 'western' }

async function loadPrefs(): Promise<StudioPrefs & { vocalsVolume: number; musicVolume: number }> {
  const s = window.muzi.settings
  const [inputDeviceId, outputDeviceId, latencyMs, latencyOutputLabel, octaveFree, notation, vocalsVolume, musicVolume] = await Promise.all([
    s.get('studio.inputDeviceId'), s.get('studio.outputDeviceId'), s.get('studio.latencyMs'), s.get('studio.latencyOutputLabel'),
    s.get('studio.octaveFree'), s.get('studio.notation'), s.get('studio.vocalsVolume'), s.get('studio.musicVolume'),
  ])
  return { inputDeviceId, outputDeviceId, latencyMs, latencyOutputLabel, octaveFree, notation, vocalsVolume, musicVolume }
}

export function StudioScreen({ onExit }: { onExit: () => void }): React.JSX.Element {
  const snap = useSyncExternalStore(studio.subscribe, studio.getSnapshot)
  const { songs, loaded } = useLibrary()
  const ready = useMemo(() => songs.filter((s) => s.analysisStatus === 'done'), [songs])
  const [songId, setSongId] = useState<string | null>(studioSelection.get())
  const [prefs, setPrefs] = useState<StudioPrefs>(DEFAULT_PREFS)
  const [prefsLoaded, setPrefsLoaded] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [calibrating, setCalibrating] = useState(false)
  const [micCheck, setMicCheck] = useState(false)
  const [loopA, setLoopA] = useState<number | null>(null)
  const [outputLabel, setOutputLabel] = useState('')

  // Pick a song: the requested one, else the first analysed song
  useEffect(() => {
    if (!loaded) return
    if (!songId || !ready.some((s) => s.id === songId)) setSongId(ready[0]?.id ?? null)
  }, [loaded, ready, songId])

  // Enter: stop Library playback, load prefs, start the mic. Leave: release audio.
  useEffect(() => {
    playback.pause()
    let live = true
    void loadPrefs().then(async (p) => {
      if (!live) return
      setPrefs(p)
      setPrefsLoaded(true)
      studio.configure({ latencyMs: p.latencyMs, octaveFree: p.octaveFree, vocalsVolume: p.vocalsVolume, musicVolume: p.musicVolume })
      await studio.setOutputDevice(p.outputDeviceId).catch(() => {})
      void studio.startMic(p.inputDeviceId)
    })
    return () => {
      live = false
      studio.release()
    }
  }, [])

  // Speed / key: render the requested combination (once), then switch to it
  const [preparing, setPreparing] = useState<Preparing | null>(null)
  const [variantError, setVariantError] = useState<string | null>(null)
  const requestRef = useRef(0)
  useEffect(
    () =>
      window.muzi.variants.onProgress((p) => {
        setPreparing((old) => (old && p.key === variantKey(old.speedPct, old.semitones) ? { ...old, fraction: p.fraction } : old))
      }),
    [],
  )
  // Clicks are settled for 0.7 s before rendering, so −1, −2, −3 in quick
  // succession renders only −3 (each render takes ~30–40 s on a full song).
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const changeVariant = useCallback((speedPct: number, semitones: number) => {
    const id = studio.getSnapshot().songId
    if (!id) return
    const req = ++requestRef.current
    setVariantError(null)
    if (debounceRef.current) clearTimeout(debounceRef.current)
    const snap = studio.getSnapshot()
    if (speedPct === snap.speedPct && semitones === snap.semitones) {
      // Back to what's already playing: just drop the pending request
      setPreparing(null)
      void window.muzi.variants.cancel()
      return
    }
    const original = speedPct === 100 && semitones === 0
    setPreparing({ speedPct, semitones, fraction: 0, waiting: true })
    debounceRef.current = setTimeout(async () => {
      if (req !== requestRef.current) return
      if (!original) setPreparing({ speedPct, semitones, fraction: 0 })
      try {
        const key = original ? 'original' : await window.muzi.variants.prepare(id, speedPct, semitones)
        if (req !== requestRef.current || key === null) return // superseded or cancelled
        await studio.applyVariant(speedPct, semitones)
      } catch (err) {
        if (req === requestRef.current) setVariantError(`Could not prepare that speed/key: ${(err as Error).message}`)
      } finally {
        if (req === requestRef.current) setPreparing(null)
      }
    }, 700)
  }, [])
  const cancelVariant = (): void => {
    requestRef.current++
    if (debounceRef.current) clearTimeout(debounceRef.current)
    setPreparing(null)
    void window.muzi.variants.cancel()
  }

  useEffect(() => {
    if (!songId) return
    studioSelection.set(songId)
    setLoopA(null)
    if (requestRef.current) cancelVariant()
    void studio.load(songId).then(() => {
      // Opened via "Loop it" in a report: start on that section
      const req = studioLoopRequest.take(songId)
      if (req && studio.getSnapshot().songId === songId) studio.setLoop({ start: req.start, end: Math.min(req.end, studio.getSnapshot().durationSec) })
    })
  }, [songId])

  // Finish & score: save the take as a session and open its report
  const [finishing, setFinishing] = useState(false)
  const [finishMsg, setFinishMsg] = useState<string | null>(null)
  const finish = useCallback(async () => {
    setFinishing(true)
    setFinishMsg(null)
    try {
      const r = await finishTake(studio)
      if (r.ok) {
        reportSelection.set(r.session.id)
        navigation.go('report')
      } else setFinishMsg(r.reason)
    } catch (err) {
      setFinishMsg(`Could not save this take: ${(err as Error).message}`)
    } finally {
      setFinishing(false)
    }
  }, [])

  // Song played to the end with enough singing: score it automatically
  useEffect(() => {
    studio.onEnded = () => {
      if (studio.getSnapshot().mic === 'on' && studio.attemptedSec() >= 10) void finish()
    }
    return () => {
      studio.onEnded = null
    }
  }, [finish])

  // Output device label (for calibration bookkeeping)
  useEffect(() => {
    void navigator.mediaDevices.enumerateDevices().then((ds) => {
      const out = ds.find((d) => d.kind === 'audiooutput' && (d.deviceId === prefs.outputDeviceId || (!prefs.outputDeviceId && d.deviceId === 'default')))
      setOutputLabel(out?.label ?? '')
    })
  }, [prefs.outputDeviceId, snap.mic])

  const changePrefs = useCallback(
    (p: Partial<StudioPrefs>) => {
      setPrefs((old) => ({ ...old, ...p }))
      const s = window.muzi.settings
      if (p.inputDeviceId !== undefined) {
        void s.set('studio.inputDeviceId', p.inputDeviceId)
        void studio.startMic(p.inputDeviceId)
      }
      if (p.outputDeviceId !== undefined) {
        void s.set('studio.outputDeviceId', p.outputDeviceId)
        void studio.setOutputDevice(p.outputDeviceId)
      }
      if (p.latencyMs !== undefined) {
        void s.set('studio.latencyMs', p.latencyMs)
        studio.configure({ latencyMs: p.latencyMs })
      }
      if (p.latencyOutputLabel !== undefined) void s.set('studio.latencyOutputLabel', p.latencyOutputLabel)
      if (p.octaveFree !== undefined) {
        void s.set('studio.octaveFree', p.octaveFree)
        studio.configure({ octaveFree: p.octaveFree })
      }
      if (p.notation !== undefined) void s.set('studio.notation', p.notation)
    },
    [],
  )

  const setVolume = (kind: 'vocalsVolume' | 'musicVolume', v: number): void => {
    studio.configure({ [kind]: v })
    void window.muzi.settings.set(kind === 'vocalsVolume' ? 'studio.vocalsVolume' : 'studio.musicVolume', v)
  }
  const toggleMic = (): void => (snap.mic === 'on' ? studio.stopMic() : void studio.startMic(prefs.inputDeviceId))
  const setB = (): void => {
    const b = studio.getPosition()
    if (loopA !== null && b - loopA >= 1) studio.setLoop({ start: loopA, end: b })
    setLoopA(null)
  }

  // Keyboard: Space play/pause, ←/→ ±5 s, M mic; Esc closes the settings panel first
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const t = e.target as HTMLElement
      if (t.closest('input, select, textarea') || e.ctrlKey || e.altKey || calibrating || micCheck) return
      if (e.key === 'Escape' && settingsOpen) {
        e.stopImmediatePropagation()
        setSettingsOpen(false)
        return
      }
      // With a button focused, Space/arrows belong to it (Space would "click" it too)
      if (t.closest('button')) return
      if (e.code === 'Space') {
        e.preventDefault()
        studio.toggle()
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        studio.seek(studio.getPosition() + (e.key === 'ArrowLeft' ? -5 : 5))
      } else if (e.key.toLowerCase() === 'm') {
        toggleMic()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })

  const song = ready.find((s) => s.id === songId) ?? null
  // Sa moves with the key
  const tonicPc = ((studio.pitch?.tonic?.pitchClass ?? 0) + snap.semitones + 12) % 12
  const latencyStale = prefs.latencyMs >= 0 && !!prefs.latencyOutputLabel && !!outputLabel && prefs.latencyOutputLabel !== outputLabel

  // ---- empty state -----------------------------------------------------------
  if (loaded && ready.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 text-center">
        <h1 className="text-2xl font-semibold tracking-tight">No songs ready to sing yet</h1>
        <p className="text-muted-foreground max-w-md text-sm">Analyse a song in the Library first. That's where Muzi learns the singer's melody.</p>
        <div className="flex gap-2">
          <Button onClick={onExit}>
            <ArrowLeft /> Back
          </Button>
          <Button variant="primary" onClick={() => navigation.go('library')}>
            <Library /> Open Library
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-full flex-col gap-3 px-5 pt-2 pb-4">
      <header className="flex items-center gap-3">
        <Button variant="ghost" size="sm" onClick={onExit}>
          <ArrowLeft /> Leave <kbd className="ml-1 font-mono opacity-60">Esc</kbd>
        </Button>
        <select
          aria-label="Song"
          className="bg-card/70 h-8 max-w-[380px] truncate rounded-lg border px-2 text-sm font-medium outline-none"
          value={songId ?? ''}
          onChange={(e) => setSongId(e.target.value)}
        >
          {ready.map((s) => (
            <option key={s.id} value={s.id}>
              {s.title}
              {s.artist ? ` · ${s.artist}` : ''}
            </option>
          ))}
        </select>
        {snap.recording && (
          <span className="text-destructive flex items-center gap-1.5 text-xs font-semibold" role="status" data-testid="rec-indicator">
            <span className="bg-destructive size-2 animate-pulse rounded-full" /> REC
          </span>
        )}
        {studio.pitch?.tonic && (
          <span className="text-muted-foreground text-xs">
            Sa = <span className="text-foreground font-medium">{pitchClassName(tonicPc)}</span>
          </span>
        )}
        <div className="ml-auto flex items-center gap-2">
          {(prefs.latencyMs < 0 || latencyStale) && prefsLoaded && (
            <Button size="sm" variant="secondary" className="border-sharp/40 text-sharp" onClick={() => setCalibrating(true)}>
              <AlertTriangle /> {latencyStale ? 'Headphones changed: recalibrate' : 'Calibrate timing'}
            </Button>
          )}
          <Button size="sm" variant={settingsOpen ? 'primary' : 'secondary'} onClick={() => setSettingsOpen((o) => !o)} aria-expanded={settingsOpen}>
            <Settings2 /> Studio settings
          </Button>
          <Button size="sm" variant="primary" disabled={finishing || snap.status === 'loading'} onClick={() => void finish()} title="Score this take and see your report">
            <Flag /> {finishing ? 'Scoring…' : 'Finish & score'}
          </Button>
        </div>
      </header>

      {finishMsg && (
        <div className="text-muted-foreground flex items-center gap-2 rounded-lg border px-3 py-2 text-xs" role="status" data-testid="finish-msg">
          <AlertTriangle className="text-user-line size-3.5 shrink-0" /> {finishMsg}
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setFinishMsg(null)} aria-label="Dismiss">
            <X />
          </Button>
        </div>
      )}

      {snap.micError && (
        <div className="border-destructive/40 text-destructive flex items-center gap-2 rounded-lg border px-3 py-2 text-xs" role="alert">
          <AlertTriangle className="size-3.5 shrink-0" /> {snap.micError}
          <Button size="sm" className="ml-auto" onClick={() => void studio.startMic(prefs.inputDeviceId)}>
            Try again
          </Button>
        </div>
      )}

      <div className="flex min-h-0 flex-1 gap-3">
        <div className="bg-card/40 relative min-w-0 flex-1 overflow-hidden rounded-xl border">
          {snap.status === 'loading' && <div className="text-muted-foreground absolute inset-0 flex items-center justify-center text-sm">Loading {song?.title}…</div>}
          {snap.status === 'error' && <div className="text-destructive absolute inset-0 flex items-center justify-center text-sm">{snap.error}</div>}
          <PitchGraph notation={prefs.notation} />
        </div>

        <aside className="bg-card/60 relative w-[272px] shrink-0 overflow-hidden rounded-xl border p-4 backdrop-blur-md">
          <LiveReadout notation={prefs.notation} tonicPc={tonicPc} />
          <AnimatePresence>
            {settingsOpen && (
              <motion.div
                className="bg-popover absolute inset-0 overflow-y-auto p-4"
                initial={{ x: '100%' }}
                animate={{ x: 0 }}
                exit={{ x: '100%' }}
                transition={{ type: 'spring', stiffness: 400, damping: 36 }}
              >
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="text-sm font-semibold">Studio settings</h2>
                  <Button variant="ghost" size="sm" aria-label="Close settings" onClick={() => setSettingsOpen(false)}>
                    <X />
                  </Button>
                </div>
                <StudioSettings prefs={prefs} onChange={changePrefs} onCalibrate={() => setCalibrating(true)} onMicCheck={() => setMicCheck(true)} micOn={snap.mic === 'on'} />
              </motion.div>
            )}
          </AnimatePresence>
        </aside>
      </div>

      <StudioTransport
        snap={snap}
        loopA={loopA}
        onSetA={() => setLoopA(studio.getPosition())}
        onSetB={setB}
        onClearLoop={() => {
          studio.setLoop(null)
          setLoopA(null)
        }}
        onVolume={setVolume}
        onToggleMic={toggleMic}
        speedKey={
          <SpeedKeyControls
            speedPct={snap.speedPct}
            semitones={snap.semitones}
            preparing={preparing}
            disabled={snap.status !== 'ready' && snap.status !== 'playing'}
            onChange={changeVariant}
            onCancel={cancelVariant}
          />
        }
      />
      {variantError && <p className="text-destructive -mt-1 text-xs">{variantError}</p>}

      <MicCheckDialog open={micCheck} onClose={() => setMicCheck(false)} />
      <CalibrationDialog
        open={calibrating}
        outputLabel={outputLabel}
        onClose={() => setCalibrating(false)}
        onSaved={(ms) => {
          changePrefs({ latencyMs: ms, latencyOutputLabel: outputLabel })
          setCalibrating(false)
        }}
      />
    </div>
  )
}
