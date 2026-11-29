import { useEffect, useState } from 'react'
import { AlertTriangle, Gauge, Mic, RotateCw, Sparkles, X, Zap } from 'lucide-react'
import { navigation, studioSelection } from '@/state/navigation'
import type { SeparatorChoice, Song } from '@shared/ipc'
import { playback, type PlaybackTrack } from '@/audio/PlaybackEngine'
import { Button } from '@/components/ui/button'
import { useAnalysisProgress, useAnalysisSummary, usePitchData } from '@/hooks/useAnalysis'
import { usePlayback } from '@/hooks/usePlayback'
import { useSetupStatus } from '@/hooks/useSetupStatus'
import { midiToName } from '@/lib/notes'
import { cn } from '@/lib/utils'
import { PitchOverview } from './PitchOverview'
import { ProgressiveFluxLoader } from '@/components/ui/progressive-flux-loader'

/** Phase labels at the exact points where the engine reports each stage (engine/muzi_engine/analysis.py). */
const ANALYSIS_PHASES = [
  { at: 0, label: 'Decoding audio' },
  { at: 4, label: 'Loading the AI model' },
  { at: 5, label: 'Separating the voice' },
  { at: 81, label: 'Saving the tracks' },
  { at: 86, label: 'Tracing the melody' },
  { at: 97, label: 'Finding Sa' },
  { at: 100, label: 'Done' },
]

function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T
  options: { value: T; label: string; title?: string }[]
  onChange: (v: T) => void
  label: string
}): React.JSX.Element {
  return (
    <div role="radiogroup" aria-label={label} className="bg-muted inline-flex rounded-lg p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          title={o.title}
          onClick={() => onChange(o.value)}
          className={cn(
            'h-7 rounded-md px-2.5 text-[11px] font-medium transition-colors',
            value === o.value ? 'bg-card text-foreground shadow-sm ring-1 ring-border' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }): React.JSX.Element {
  return (
    <div className="bg-muted/50 rounded-lg px-3 py-2" title={hint}>
      <div className="text-muted-foreground text-[10px] uppercase tracking-[0.12em]">{label}</div>
      <div className="mt-0.5 text-sm font-semibold">{value}</div>
    </div>
  )
}

export function AnalysisCard({ song }: { song: Song }): React.JSX.Element {
  const status = song.analysisStatus
  const progress = useAnalysisProgress(song.id)
  const summary = useAnalysisSummary(song.id, status)
  const pitch = usePitchData(song.id, status === 'done', summary?.createdAt)
  const { songId: loadedId, track } = usePlayback()
  const [separator, setSeparator] = useState<SeparatorChoice>('melband')
  const [notation, setNotation] = useState<'western' | 'sargam'>('western')
  const setup = useSetupStatus()
  // The Quality model is optional in installed builds (it can be added in Settings)
  const qualityMissing = setup?.models.some((m) => m.id === 'melband' && !m.installed) ?? false

  useEffect(() => void window.muzi.settings.get('analysis.separator').then(setSeparator), [])
  const chooseSeparator = (s: SeparatorChoice): void => {
    if (s === 'melband' && qualityMissing) return
    setSeparator(s)
    void window.muzi.settings.set('analysis.separator', s)
  }

  // Leave stem playback if the analysis goes away (e.g. re-analysing)
  useEffect(() => {
    if (status !== 'done' && loadedId === song.id && track !== 'original') void playback.load(song.id, 'original')
  }, [status, loadedId, song.id, track])

  // Fall back to Fast if the saved choice is Quality but its model isn't installed
  useEffect(() => {
    if (qualityMissing && separator === 'melband') chooseSeparator('demucs')
  }, [qualityMissing, separator])

  const start = (): void => void window.muzi.analysis.start(song.id)
  const cancel = (): void => void window.muzi.analysis.cancel(song.id)
  const busy = status === 'queued' || status === 'running'
  const pct = Math.round((progress?.fraction ?? 0) * 100)

  return (
    <div className="bg-card/60 rounded-xl border p-4 backdrop-blur-md">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="text-sm font-semibold">Vocal analysis</h3>
          <p className="text-muted-foreground mt-0.5 text-xs">
            Separates the singer's voice and extracts their pitch line for the Studio. Runs on your computer.
          </p>
        </div>
        {busy ? (
          <Button onClick={cancel}>
            <X /> Cancel
          </Button>
        ) : status === 'done' ? (
          <div className="flex gap-2">
            <Button variant="ghost" onClick={start} title="Run the analysis again with the selected model">
              <RotateCw /> Re-analyse
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                studioSelection.set(song.id)
                navigation.go('studio')
              }}
            >
              <Mic /> Practise in Studio
            </Button>
          </div>
        ) : (
          <Button variant="primary" onClick={start}>
            <Sparkles /> {status === 'failed' ? 'Try again' : 'Analyse'}
          </Button>
        )}
      </div>

      {!busy && (
        <div className="mt-3 flex items-center gap-2 text-xs">
          <span className="text-muted-foreground">Separation model</span>
          <Segmented
            label="Separation model"
            value={separator}
            onChange={chooseSeparator}
            options={[
              {
                value: 'melband',
                label: 'Quality',
                title: qualityMissing
                  ? 'Not installed — add the Quality model in Settings › AI models'
                  : 'Mel-RoFormer: cleanest vocals, ~1 min per song on a GPU',
              },
              { value: 'demucs', label: 'Fast', title: 'Demucs: ~5× faster, can miss notes that blend with instruments' },
            ]}
          />
        </div>
      )}

      {busy && (
        <div className="mt-4 space-y-2" data-testid="analysis-progress">
          {/* 21st.dev Progressive Flux Loader, driven by the engine's real progress */}
          <ProgressiveFluxLoader
            value={status === 'queued' ? 0 : pct}
            phases={status === 'queued' ? [{ at: 0, label: 'Waiting in line' }] : ANALYSIS_PHASES}
            className="max-w-none gap-3"
            textClassName="text-lg sm:text-lg text-foreground/80"
            barClassName="h-3"
            ariaLabel="Analysis progress"
          />
          <div className="text-muted-foreground flex justify-between text-[11px]" role="status" aria-live="polite">
            <span>{status === 'queued' ? 'Waiting for another song to finish…' : (progress?.stage ?? 'Starting…')}</span>
            {status === 'running' && <span className="font-mono">{pct}%</span>}
          </div>
          <p className="text-muted-foreground text-[11px]">The first analysis after starting Muzi also loads the AI models (a few seconds).</p>
        </div>
      )}

      {status === 'failed' && (
        <p className="text-destructive mt-3 flex items-start gap-1.5 text-xs">
          <AlertTriangle className="mt-px size-3.5 shrink-0" /> {song.analysisError ?? 'Analysis failed.'}
        </p>
      )}

      {status === 'done' && summary && (
        <div className="mt-4 space-y-3">
          <div className="grid grid-cols-4 gap-2">
            <Stat
              label="Home note (Sa)"
              value={summary.tonic ? `${summary.tonic.name}${summary.tonic.confidence < 0.3 ? ' ?' : ''}` : '—'}
              hint={summary.tonic ? `Estimated from the melody. Confidence ${Math.round(summary.tonic.confidence * 100)}%.` : 'Not enough singing to estimate'}
            />
            <Stat
              label="Vocal range"
              value={summary.stats.rangeLowMidi != null && summary.stats.rangeHighMidi != null ? `${midiToName(summary.stats.rangeLowMidi)}–${midiToName(summary.stats.rangeHighMidi)}` : '—'}
              hint="2nd to 98th percentile of the singer's pitch"
            />
            <Stat label="Singing found" value={`${Math.round(summary.stats.voicedRatio * 100)}%`} hint={`${Math.round(summary.stats.voicedSec)} s of the song has a sung melody`} />
            <Stat
              label="Uncertain"
              value={`${Math.round(summary.stats.unreliableSec)} s`}
              hint="Time where the voice is audible but the pitch couldn't be determined reliably (shaded in the graph). It won't count against you."
            />
          </div>

          <div className="flex items-center justify-between gap-2">
            <Segmented<PlaybackTrack>
              label="Listen to"
              value={loadedId === song.id ? track : 'original'}
              onChange={(t) => void playback.load(song.id, t)}
              options={[
                { value: 'original', label: 'Original' },
                { value: 'vocals', label: 'Vocals only' },
                { value: 'instrumental', label: 'Instrumental' },
              ]}
            />
            <Segmented
              label="Note names"
              value={notation}
              onChange={setNotation}
              options={[
                { value: 'western', label: 'C D E' },
                { value: 'sargam', label: 'Sa Re Ga', title: summary.tonic ? `Relative to Sa = ${summary.tonic.name}` : undefined },
              ]}
            />
          </div>

          {pitch ? (
            <div className="bg-background/40 rounded-lg border p-2">
              <PitchOverview songId={song.id} data={pitch} notation={notation} />
            </div>
          ) : (
            <div className="text-muted-foreground h-44 text-center text-xs leading-[11rem]">Loading pitch line…</div>
          )}

          <p className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
            <span className="flex items-center gap-1">
              {summary.separator === 'melband' ? <Gauge className="size-3" /> : <Zap className="size-3" />} {summary.separatorLabel} + {summary.pitchModel}
            </span>
            <span>
              {summary.timings.totalSec.toFixed(0)} s on {summary.device.name}
            </span>
            <span className="flex items-center gap-1">
              <span className="bg-sharp/30 inline-block size-2.5 rounded-sm" /> uncertain pitch
            </span>
          </p>
        </div>
      )}
    </div>
  )
}
