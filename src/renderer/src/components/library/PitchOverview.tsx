import { useEffect, useRef } from 'react'
import type { PitchData } from '@shared/ipc'
import { playback } from '@/audio/PlaybackEngine'
import { usePlayback } from '@/hooks/usePlayback'
import { midiToName, midiToSargam } from '@/lib/notes'

const LABEL_W = 40

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

/**
 * Whole-song view of the extracted reference pitch (not the Studio graph).
 * Horizontal: time. Vertical: pitch, one faint lane per semitone, labelled
 * in Western note names or Sargam relative to the detected tonic.
 * Shaded bands mark stretches where the reference is unreliable.
 */
export function PitchOverview({ songId, data, notation }: { songId: string; data: PitchData; notation: 'western' | 'sargam' }): React.JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const { songId: loadedId, status, durationSec } = usePlayback()
  const drawRef = useRef<() => void>(() => {})

  useEffect(() => {
    drawRef.current = () => {
      const canvas = canvasRef.current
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

      const lo = Math.floor((data.stats.rangeLowMidi ?? 55) - 2)
      const hi = Math.ceil((data.stats.rangeHighMidi ?? 72) + 2)
      const songSec = data.frameCount * data.hopSec
      const plotW = w - LABEL_W
      const x = (sec: number): number => LABEL_W + (sec / songSec) * plotW
      const y = (midi: number): number => h - 4 - ((midi - lo) / (hi - lo)) * (h - 8)
      const tonicPc = data.tonic?.pitchClass ?? 0
      const fg = cssVar('--foreground')
      const muted = cssVar('--muted-foreground')

      // Unreliable stretches
      g.fillStyle = cssVar('--sharp')
      g.globalAlpha = 0.12
      for (const [a, b] of data.unreliable) g.fillRect(x(a), 0, Math.max(1, x(b) - x(a)), h)
      g.globalAlpha = 1

      // Semitone lanes (every lane faint; Sa / C lines stronger)
      const isAnchor = (m: number): boolean =>
        notation === 'sargam' ? (((m - tonicPc) % 12) + 12) % 12 === 0 : ((m % 12) + 12) % 12 === 0
      for (let m = lo; m <= hi; m++) {
        g.fillStyle = muted
        g.globalAlpha = isAnchor(m) ? 0.3 : 0.08
        g.fillRect(LABEL_W, Math.round(y(m)), plotW, 1)
      }
      g.globalAlpha = 1

      // Labels: anchors (C or Sa) first, then natural notes, then the rest,
      // each only if it keeps a minimum gap to labels already placed.
      const MIN_GAP = 11
      g.font = '10px "Geist Mono Variable", monospace'
      g.textBaseline = 'middle'
      const labelOf = (m: number): string => (notation === 'sargam' ? midiToSargam(m, tonicPc) : midiToName(m))
      const isNatural = (label: string): boolean =>
        notation === 'sargam' ? !/^[rgdn]/.test(label) && label !== 'Ma′' : !label.includes('♯')
      const lanes = Array.from({ length: hi - lo + 1 }, (_, i) => lo + i)
      const priority = (m: number): number => (isAnchor(m) ? 0 : isNatural(labelOf(m)) ? 1 : 2)
      const placed: number[] = []
      for (const m of [...lanes].sort((a, b) => priority(a) - priority(b))) {
        const py = y(m)
        if (placed.some((p) => Math.abs(p - py) < MIN_GAP)) continue
        placed.push(py)
        g.fillStyle = isAnchor(m) ? fg : muted
        g.fillText(labelOf(m), 2, py)
      }

      // Reference contour (breaks where nobody sings)
      g.strokeStyle = cssVar('--ref-line')
      g.lineWidth = 1.5
      g.lineJoin = 'round'
      g.beginPath()
      let pen = false
      const step = Math.max(1, Math.floor(data.frameCount / (plotW * 2)))
      for (let i = 0; i < data.frameCount; i += step) {
        const m = data.midi[i]
        if (m == null) {
          pen = false
          continue
        }
        const px = x(i * data.hopSec)
        const py = y(m)
        if (pen) g.lineTo(px, py)
        else g.moveTo(px, py)
        pen = true
      }
      g.stroke()

      // Playhead
      if (loadedId === songId && durationSec > 0) {
        g.fillStyle = fg
        g.fillRect(Math.round(x(playback.getPosition())), 0, 1.5, h)
      }
    }
    drawRef.current()
  }, [data, notation, loadedId, songId, durationSec])

  useEffect(() => {
    const canvas = canvasRef.current!
    const ro = new ResizeObserver(() => drawRef.current())
    ro.observe(canvas)
    const mo = new MutationObserver(() => drawRef.current())
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    const off = playback.onPositionJump(() => drawRef.current())
    return () => {
      ro.disconnect()
      mo.disconnect()
      off()
    }
  }, [])

  useEffect(() => {
    if (status !== 'playing' || loadedId !== songId) return
    let raf = 0
    const tick = (): void => {
      drawRef.current()
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [status, loadedId, songId])

  return (
    <canvas
      ref={canvasRef}
      aria-label="Reference pitch overview"
      role="img"
      className="h-44 w-full cursor-pointer"
      onPointerDown={(e) => {
        if (loadedId !== songId) return
        const r = e.currentTarget.getBoundingClientRect()
        const frac = (e.clientX - r.left - LABEL_W) / (r.width - LABEL_W)
        if (frac >= 0) playback.seek(frac * data.frameCount * data.hopSec)
      }}
    />
  )
}
