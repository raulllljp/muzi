import { useEffect, useRef, useSyncExternalStore } from 'react'
import { Headphones, Pause, Play } from 'lucide-react'
import type { SessionDetail } from '@shared/ipc'
import type { ReplayMode, ReplayPlayer } from '@/audio/replay'
import { Button } from '@/components/ui/button'
import { formatTime } from '@/lib/format'
import { cn } from '@/lib/utils'

const MODES: { mode: ReplayMode; label: string; hint: string }[] = [
  { mode: 'me', label: 'Just me', hint: 'Only your recorded voice' },
  { mode: 'music', label: 'Me + music', hint: 'Your voice over the instrumental, like you heard it' },
  { mode: 'full', label: 'Me + original', hint: "Your voice alongside the original singer, to compare" },
]

/** Listen back to a take: your voice alone, over the music, or next to the singer. */
export function ReplayPanel({ player, detail }: { player: ReplayPlayer; detail: SessionDetail }): React.JSX.Element {
  const snap = useSyncExternalStore(player.subscribe, player.getSnapshot)
  const timeRef = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    if (snap.status !== 'playing') return
    let raf = 0
    const tick = (): void => {
      raf = requestAnimationFrame(tick)
      const t = player.getSongPosition()
      if (timeRef.current && t !== null) timeRef.current.textContent = formatTime(t)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [snap.status, player])

  const rec = detail.recording!
  return (
    <section className="bg-card/60 rounded-xl border p-4 backdrop-blur-md" data-testid="replay-panel">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="flex items-center gap-1.5 text-sm font-semibold">
          <Headphones className="text-primary size-4" /> Listen back
        </h2>
        <span className="text-muted-foreground text-[11px]">
          {Math.round(rec.seconds)} s recorded · stored only on this computer
        </span>
        <div role="radiogroup" aria-label="What to hear" className="bg-muted ml-auto inline-flex rounded-lg p-0.5">
          {MODES.map((m) => {
            const disabled = m.mode !== 'me' && !snap.stemsAvailable
            return (
              <button
                key={m.mode}
                type="button"
                role="radio"
                aria-checked={snap.mode === m.mode}
                disabled={disabled}
                title={disabled ? "That speed/key version of the music is no longer saved" : m.hint}
                onClick={() => player.setMode(m.mode)}
                className={cn(
                  'h-7 rounded-md px-2.5 text-[11px] font-medium disabled:opacity-40',
                  snap.mode === m.mode ? 'bg-card text-foreground shadow-sm ring-1 ring-border' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {m.label}
              </button>
            )
          })}
        </div>
        <Button
          variant="primary"
          className="size-9 rounded-full"
          disabled={snap.status === 'loading' || snap.status === 'error'}
          aria-label={snap.status === 'playing' ? 'Pause replay' : 'Play replay'}
          onClick={() => (snap.status === 'playing' ? player.pause() : void player.play())}
        >
          {snap.status === 'playing' ? <Pause fill="currentColor" /> : <Play fill="currentColor" className="ml-0.5" />}
        </Button>
        <span className="text-muted-foreground w-10 font-mono text-xs tabular-nums" data-testid="replay-time" ref={timeRef}>
          {formatTime(player.span.start)}
        </span>
      </div>
      <p className="text-muted-foreground mt-2 text-[11px]">
        {snap.status === 'error'
          ? `Couldn't load the recording: ${snap.error}`
          : snap.status === 'loading'
            ? 'Loading…'
            : 'Tip: click a phrase bar under the graph to replay from there.'}
      </p>
    </section>
  )
}
