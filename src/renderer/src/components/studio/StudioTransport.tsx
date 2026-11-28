import { useEffect, useRef } from 'react'
import { FastForward, Mic, MicOff, Pause, Play, Repeat, Rewind, RotateCcw, X } from 'lucide-react'
import { studio, type StudioSnapshot } from '@/audio/studio/StudioEngine'
import { Button } from '@/components/ui/button'
import { formatTime } from '@/lib/format'
import { cn } from '@/lib/utils'

function Clock(): React.JSX.Element {
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    let raf = 0
    const tick = (): void => {
      raf = requestAnimationFrame(tick)
      const t = formatTime(studio.getHeardPosition())
      if (ref.current && ref.current.textContent !== t) ref.current.textContent = t
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [])
  return <span ref={ref} data-testid="studio-time">0:00</span>
}

function Slider({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }): React.JSX.Element {
  return (
    <label className="flex items-center gap-2 text-[11px]">
      <span className="text-muted-foreground w-12">{label}</span>
      <input
        type="range"
        min={0}
        max={1}
        step={0.01}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="accent-primary h-1 w-24 cursor-pointer"
        aria-label={`${label} volume`}
      />
      <span className="text-muted-foreground w-8 font-mono tabular-nums">{Math.round(value * 100)}</span>
    </label>
  )
}

export function StudioTransport({
  snap,
  loopA,
  onSetA,
  onSetB,
  onClearLoop,
  onVolume,
  onToggleMic,
  speedKey,
}: {
  speedKey?: React.ReactNode
  snap: StudioSnapshot
  loopA: number | null
  onSetA: () => void
  onSetB: () => void
  onClearLoop: () => void
  onVolume: (kind: 'vocalsVolume' | 'musicVolume', v: number) => void
  onToggleMic: () => void
}): React.JSX.Element {
  const playable = snap.status === 'ready' || snap.status === 'playing'
  const micOn = snap.mic === 'on'

  return (
    <div className="bg-card/70 flex flex-wrap items-center gap-x-5 gap-y-2 rounded-xl border px-4 py-2.5 backdrop-blur-md">
      <div className="flex items-center gap-1">
        <Button variant="ghost" size="icon" aria-label="Restart" disabled={!playable} onClick={() => studio.seek(snap.loop?.start ?? 0)}>
          <RotateCcw />
        </Button>
        <Button variant="ghost" size="icon" aria-label="Back 5 seconds" disabled={!playable} onClick={() => studio.seek(studio.getPosition() - 5)}>
          <Rewind />
        </Button>
        <Button
          variant="primary"
          className="size-11 rounded-full [&_svg]:size-5"
          aria-label={snap.status === 'playing' ? 'Pause' : 'Play'}
          title="Space"
          disabled={!playable}
          onClick={() => studio.toggle()}
        >
          {snap.status === 'playing' ? <Pause fill="currentColor" /> : <Play fill="currentColor" className="ml-0.5" />}
        </Button>
        <Button variant="ghost" size="icon" aria-label="Forward 5 seconds" disabled={!playable} onClick={() => studio.seek(studio.getPosition() + 5)}>
          <FastForward />
        </Button>
        <span className="text-muted-foreground ml-2 font-mono text-xs tabular-nums">
          <span className="text-foreground">
            <Clock />
          </span>{' '}
          / {formatTime(snap.durationSec)}
        </span>
      </div>

      <div className="flex items-center gap-1.5" role="group" aria-label="Loop a section">
        <Repeat className={cn('size-3.5', snap.loop ? 'text-primary' : 'text-muted-foreground')} aria-hidden />
        {snap.loop ? (
          <>
            <span className="font-mono text-xs">
              {formatTime(snap.loop.start)}–{formatTime(snap.loop.end)}
            </span>
            <Button variant="ghost" size="sm" onClick={onClearLoop} aria-label="Stop looping">
              <X />
            </Button>
          </>
        ) : (
          <>
            <Button size="sm" disabled={!playable} onClick={onSetA} title="Mark loop start at the current position">
              {loopA !== null ? `A ${formatTime(loopA)}` : 'Set A'}
            </Button>
            <Button size="sm" disabled={!playable || loopA === null} onClick={onSetB} title="Mark loop end and start looping">
              Set B
            </Button>
          </>
        )}
      </div>

      <div className="flex flex-col gap-1">
        <Slider label="Voice" value={snap.vocalsVolume} onChange={(v) => onVolume('vocalsVolume', v)} />
        <Slider label="Music" value={snap.musicVolume} onChange={(v) => onVolume('musicVolume', v)} />
      </div>

      {speedKey}

      <div className="ml-auto flex flex-col items-end gap-0.5">
        <Button
          className={cn(snap.recording && 'border-destructive/60 text-destructive')}
          onClick={() => studio.setRecording(!snap.recording)}
          aria-pressed={snap.recording}
          title={
            snap.recording
              ? 'Recording your voice with this take. Click to stop and discard it.'
              : 'Record your voice with this take so you can listen back in the report. Stored only on this computer.'
          }
        >
          <span className={cn('size-2.5 rounded-full', snap.recording ? 'bg-destructive animate-pulse' : 'bg-muted-foreground/60')} aria-hidden />
          {snap.recording ? 'Recording' : 'Record voice'}
        </Button>
        <span className="text-muted-foreground text-[10px]" data-testid="record-hint">
          {snap.recording ? 'You can listen back in the report' : 'Off: switch on to listen back later'}
        </span>
      </div>
      <Button
        className={cn(micOn && 'border-on-pitch/50 text-on-pitch')}
        onClick={onToggleMic}
        disabled={snap.mic === 'starting'}
        title={micOn ? snap.micLabel : 'Turn on the microphone (M)'}
      >
        {micOn ? <Mic /> : <MicOff />}
        {micOn ? 'Mic on' : snap.mic === 'starting' ? 'Starting…' : 'Mic off'}
      </Button>
    </div>
  )
}
