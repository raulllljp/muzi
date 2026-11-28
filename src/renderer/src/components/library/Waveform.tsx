import { useEffect, useRef, useState } from 'react'
import { playback } from '@/audio/PlaybackEngine'
import { peaksFromBuffer, type Peaks } from '@/audio/peaks'
import { usePlayback } from '@/hooks/usePlayback'
import { formatTime } from '@/lib/format'

const BAR = 3 // px per bar (2px bar + 1px gap), in CSS pixels

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

/**
 * Song overview waveform on a <canvas>, with the played part highlighted and a
 * playhead. Click or drag to seek; ←/→ when focused. Redraws on animation
 * frames only while playing, so it costs nothing when paused.
 */
export function Waveform({ songId }: { songId: string }): React.JSX.Element {
  const { songId: loadedId, status, durationSec } = usePlayback()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const peaksRef = useRef<Peaks | null>(null)
  const drawRef = useRef<() => void>(() => {})
  const [hover, setHover] = useState<{ x: number; t: number } | null>(null)
  const ready = loadedId === songId && (status === 'ready' || status === 'playing')

  // Draw function: reads the live position directly from the engine.
  useEffect(() => {
    drawRef.current = () => {
      const canvas = canvasRef.current
      const peaks = peaksRef.current
      if (!canvas) return
      const dpr = window.devicePixelRatio || 1
      const w = canvas.clientWidth
      const h = canvas.clientHeight
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr)
        canvas.height = Math.round(h * dpr)
      }
      const g = canvas.getContext('2d')!
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
      g.clearRect(0, 0, w, h)
      if (!peaks) return

      const progress = durationSec > 0 ? playback.getPosition() / durationSec : 0
      const playedX = progress * w
      const played = g.createLinearGradient(0, 0, w, 0)
      played.addColorStop(0, cssVar('--primary'))
      played.addColorStop(1, cssVar('--accent'))
      const unplayed = cssVar('--muted-foreground')

      const bars = peaks.min.length
      const mid = h / 2
      const scale = (h / 2 - 2) / Math.max(peaks.absMax, 0.01)
      for (let i = 0; i < bars; i++) {
        const x = i * BAR
        const top = Math.max(1, -peaks.min[i]! * scale)
        const bottom = Math.max(1, peaks.max[i]! * scale)
        g.globalAlpha = x < playedX ? 1 : 0.35
        g.fillStyle = x < playedX ? played : unplayed
        g.fillRect(x, mid - bottom, BAR - 1, top + bottom)
      }
      g.globalAlpha = 1
      g.fillStyle = cssVar('--foreground')
      g.fillRect(Math.round(playedX), 0, 1.5, h)
    }
  }, [durationSec])

  // (Re)compute peaks when the song's audio is ready or the width changes.
  useEffect(() => {
    const wrap = wrapRef.current
    if (!wrap) return
    const recompute = (): void => {
      const buffer = playback.audioBuffer
      peaksRef.current = ready && buffer ? peaksFromBuffer(buffer, Math.floor(wrap.clientWidth / BAR)) : null
      drawRef.current()
    }
    recompute()
    const ro = new ResizeObserver(recompute)
    ro.observe(wrap)
    const mo = new MutationObserver(() => drawRef.current()) // theme switch
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    const offJump = playback.onPositionJump(() => drawRef.current())
    return () => {
      ro.disconnect()
      mo.disconnect()
      offJump()
    }
  }, [ready])

  // Animate only while playing; one final draw on pause/end.
  useEffect(() => {
    drawRef.current()
    if (status !== 'playing' || loadedId !== songId) return
    let raf = 0
    const tick = (): void => {
      drawRef.current()
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [status, loadedId, songId])

  const timeAt = (clientX: number): { x: number; t: number } => {
    const rect = wrapRef.current!.getBoundingClientRect()
    const x = Math.min(Math.max(0, clientX - rect.left), rect.width)
    return { x, t: (x / rect.width) * durationSec }
  }

  const onPointerDown = (e: React.PointerEvent): void => {
    if (!ready) return
    e.currentTarget.setPointerCapture(e.pointerId)
    playback.seek(timeAt(e.clientX).t)
  }
  const onPointerMove = (e: React.PointerEvent): void => {
    if (!ready) return
    const pos = timeAt(e.clientX)
    setHover(pos)
    if (e.buttons === 1) playback.seek(pos.t)
  }

  return (
    <div
      ref={wrapRef}
      role="slider"
      tabIndex={ready ? 0 : -1}
      aria-label="Song position"
      aria-valuemin={0}
      aria-valuemax={Math.round(durationSec)}
      aria-valuenow={Math.round(playback.getPosition())}
      aria-valuetext={formatTime(playback.getPosition())}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerLeave={() => setHover(null)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault()
          e.stopPropagation()
          playback.seek(playback.getPosition() + (e.key === 'ArrowLeft' ? -5 : 5))
        }
      }}
      className="relative h-24 w-full cursor-pointer touch-none rounded-lg"
    >
      <canvas ref={canvasRef} className="absolute inset-0 size-full" />
      {!ready && (
        <div className="text-muted-foreground absolute inset-0 flex items-center justify-center text-xs">
          {status === 'error' && loadedId === songId ? 'Could not decode this file' : 'Loading audio…'}
        </div>
      )}
      {hover && ready && (
        <div
          className="bg-popover pointer-events-none absolute -top-7 -translate-x-1/2 rounded-md border px-1.5 py-0.5 font-mono text-[10px] shadow"
          style={{ left: hover.x }}
        >
          {formatTime(hover.t)}
        </div>
      )}
    </div>
  )
}
