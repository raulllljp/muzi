import { useEffect, useRef } from 'react'
import { Pause, Play, RotateCcw, Rewind, FastForward, Volume1, Volume2, VolumeX } from 'lucide-react'
import { playback } from '@/audio/PlaybackEngine'
import { usePlayback } from '@/hooks/usePlayback'
import { formatTime } from '@/lib/format'
import { Button } from '@/components/ui/button'

/** Elapsed time, updated on animation frames by writing to the DOM directly (no React re-renders). */
function Elapsed(): React.JSX.Element {
  const ref = useRef<HTMLSpanElement>(null)
  const { status } = usePlayback()
  useEffect(() => {
    const write = (): void => {
      if (ref.current) ref.current.textContent = formatTime(playback.getPosition())
    }
    write()
    const offJump = playback.onPositionJump(write)
    if (status !== 'playing') return offJump
    let raf = 0
    const tick = (): void => {
      write()
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      offJump()
    }
  }, [status])
  return (
    <span ref={ref} data-testid="elapsed">
      0:00
    </span>
  )
}

export function Transport(): React.JSX.Element {
  const { status, durationSec, volume } = usePlayback()
  const playable = status === 'ready' || status === 'playing'
  const VolumeIcon = volume === 0 ? VolumeX : volume < 0.5 ? Volume1 : Volume2

  return (
    <div className="flex items-center gap-2">
      <Button variant="ghost" size="icon" onClick={() => playback.restart()} disabled={!playable} aria-label="Restart">
        <RotateCcw />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        onClick={() => playback.seek(playback.getPosition() - 5)}
        disabled={!playable}
        aria-label="Back 5 seconds"
      >
        <Rewind />
      </Button>
      <Button
        variant="primary"
        className="size-10 rounded-full [&_svg]:size-4"
        onClick={() => playback.toggle()}
        disabled={!playable}
        aria-label={status === 'playing' ? 'Pause' : 'Play'}
        title="Space"
      >
        {status === 'playing' ? <Pause fill="currentColor" /> : <Play fill="currentColor" className="ml-0.5" />}
      </Button>
      <Button
        variant="ghost"
        size="icon"
        onClick={() => playback.seek(playback.getPosition() + 5)}
        disabled={!playable}
        aria-label="Forward 5 seconds"
      >
        <FastForward />
      </Button>

      <div className="text-muted-foreground ml-1 font-mono text-xs tabular-nums">
        <span className="text-foreground">
          <Elapsed />
        </span>{' '}
        / {formatTime(durationSec)}
      </div>

      <label className="text-muted-foreground ml-auto flex items-center gap-2">
        <VolumeIcon className="size-4" aria-hidden />
        <span className="sr-only">Volume</span>
        <input
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={volume}
          onChange={(e) => playback.setVolume(Number(e.target.value))}
          className="accent-primary h-1 w-24 cursor-pointer"
        />
      </label>
    </div>
  )
}
