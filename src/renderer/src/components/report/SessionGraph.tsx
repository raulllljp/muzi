import { useEffect, useRef, useState } from 'react'
import type { PitchData, SessionTake } from '@shared/ipc'
import { pitchCredit, rollingMedian, type PhraseScore } from '@shared/scoring'
import { formatTime } from '@/lib/format'
import { midiToName } from '@/lib/notes'

function cssVar(n: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(n).trim()
}

const LABEL_W = 40
const STRIP_H = 14

/**
 * Whole-take comparison: the singer's line (cyan) and yours, aligned per phrase
 * exactly as the score was computed, coloured by pitch credit. Underneath, one
 * bar per phrase coloured by its score.
 */
export function SessionGraph({
  pitch,
  take,
  phrases,
  octaveFree,
  tolerance,
  zeroCredit,
  semitones = 0,
  onSeek,
  getPlayhead,
}: {
  pitch: PitchData
  take: SessionTake
  phrases: PhraseScore[]
  octaveFree: boolean
  tolerance: number
  zeroCredit: number
  semitones?: number
  /** Replay from a song time (click on the graph) */
  onSeek?: (songSec: number) => void
  /** Current replay position (song time), drawn as a playhead */
  getPlayhead?: () => number | null
}): React.JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const headRef = useRef<HTMLDivElement>(null)
  const [hover, setHover] = useState<{ x: number; p: PhraseScore } | null>(null)
  const hop = take.hopSec
  const t0 = take.startFrame * hop
  const t1 = (take.startFrame + take.midi.length) * hop

  // Replay playhead: a positioned line moved every animation frame (no redraw)
  useEffect(() => {
    if (!getPlayhead) return
    let raf = 0
    const tick = (): void => {
      raf = requestAnimationFrame(tick)
      const el = headRef.current
      const canvas = canvasRef.current
      if (!el || !canvas) return
      const t = getPlayhead()
      if (t === null || t < t0 || t > t1) {
        el.style.opacity = '0'
        return
      }
      el.style.opacity = '1'
      el.style.transform = `translateX(${LABEL_W + ((t - t0) / (t1 - t0)) * (canvas.clientWidth - LABEL_W)}px)`
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [getPlayhead, t0, t1])

  useEffect(() => {
    const canvas = canvasRef.current!
    const draw = (): void => {
      const dpr = window.devicePixelRatio || 1
      const w = canvas.clientWidth
      const h = canvas.clientHeight
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
      const g = canvas.getContext('2d')!
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
      g.clearRect(0, 0, w, h)

      // The take was sung in the practised key: shift the reference the same way
      const ref = rollingMedian(Float32Array.from(pitch.midi, (m) => (m == null ? NaN : m + semitones)))
      const user = new Float32Array(ref.length).fill(NaN)
      take.midi.forEach((m, k) => {
        if (m != null && take.startFrame + k < user.length) user[take.startFrame + k] = m
      })
      const userS = rollingMedian(user)

      const f0 = take.startFrame
      const f1 = take.startFrame + take.midi.length
      let lo = Infinity
      let hi = -Infinity
      for (let i = f0; i < f1; i++) if (Number.isFinite(ref[i]!)) (lo = Math.min(lo, ref[i]!)), (hi = Math.max(hi, ref[i]!))
      if (!Number.isFinite(lo)) return
      lo -= 3
      hi += 3
      const plotH = h - STRIP_H - 8
      const plotW = w - LABEL_W
      const x = (t: number): number => LABEL_W + ((t - t0) / (t1 - t0)) * plotW
      const y = (m: number): number => plotH - ((m - lo) / (hi - lo)) * (plotH - 8)
      const muted = cssVar('--muted-foreground')

      g.font = '10px "Geist Mono Variable", monospace'
      g.textBaseline = 'middle'
      let lastY = Infinity
      for (let m = Math.ceil(lo); m <= Math.floor(hi); m++) {
        g.fillStyle = muted
        g.globalAlpha = m % 12 === 0 ? 0.3 : 0.07
        g.fillRect(LABEL_W, Math.round(y(m)), plotW, 1)
        g.globalAlpha = 1
        if (Math.abs(lastY - y(m)) >= 12 && ![1, 3, 6, 8, 10].includes(((m % 12) + 12) % 12)) {
          lastY = y(m)
          g.fillText(midiToName(m), 2, y(m))
        }
      }

      // Reference
      g.strokeStyle = cssVar('--ref-line')
      g.lineWidth = 2
      g.lineJoin = 'round'
      g.beginPath()
      let pen = false
      for (let i = f0; i < f1; i++) {
        const m = ref[i]!
        if (!Number.isFinite(m)) {
          pen = false
          continue
        }
        if (pen) g.lineTo(x(i * hop), y(m))
        else g.moveTo(x(i * hop), y(m))
        pen = true
      }
      g.stroke()

      // User, shifted by each phrase's lag (as scored) and coloured by credit
      const on = cssVar('--on-pitch')
      const mid = cssVar('--user-line')
      const off = cssVar('--sharp')
      g.lineWidth = 2.5
      for (const p of phrases) {
        const a = Math.round(p.start / hop)
        const b = Math.round(p.end / hop)
        const lag = Math.round(p.lagMs / 1000 / hop)
        let prev: [number, number] | null = null
        for (let i = a; i < b; i++) {
          let u = userS[i + lag]
          const r = ref[i]!
          if (u === undefined || !Number.isFinite(u) || !Number.isFinite(r)) {
            prev = null
            continue
          }
          if (octaveFree) u -= 12 * Math.round((u - r) / 12)
          const credit = pitchCredit(Math.abs((u - r) * 100), tolerance, zeroCredit)
          const pt: [number, number] = [x(i * hop), y(u)]
          if (prev) {
            g.strokeStyle = credit >= 1 ? on : credit > 0 ? mid : off
            g.beginPath()
            g.moveTo(prev[0], prev[1])
            g.lineTo(pt[0], pt[1])
            g.stroke()
          }
          prev = pt
        }
      }

      // Phrase strip
      for (const p of phrases) {
        g.fillStyle = p.score >= 85 ? on : p.score >= 70 ? cssVar('--accent') : p.score >= 50 ? mid : off
        g.globalAlpha = 0.85
        g.fillRect(x(p.start), h - STRIP_H, Math.max(2, x(p.end) - x(p.start) - 1), STRIP_H)
      }
      g.globalAlpha = 1
    }
    draw()
    const ro = new ResizeObserver(draw)
    ro.observe(canvas)
    return () => ro.disconnect()
  }, [pitch, take, phrases, octaveFree, tolerance, zeroCredit, semitones, hop, t0, t1])

  return (
    <div className="relative">
      <canvas
        ref={canvasRef}
        className="h-64 w-full"
        role="img"
        aria-label="Your take compared with the original melody"
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          const t = t0 + ((e.clientX - r.left - LABEL_W) / (r.width - LABEL_W)) * (t1 - t0)
          const p = phrases.find((ph) => t >= ph.start && t <= ph.end)
          setHover(p ? { x: e.clientX - r.left, p } : null)
        }}
        onPointerLeave={() => setHover(null)}
        onPointerDown={(e) => {
          if (!onSeek) return
          const r = e.currentTarget.getBoundingClientRect()
          const t = t0 + ((e.clientX - r.left - LABEL_W) / (r.width - LABEL_W)) * (t1 - t0)
          const p = phrases.find((ph) => t >= ph.start && t <= ph.end)
          onSeek(p ? p.start : Math.max(t0, t)) // a phrase replays from its start
        }}
        style={{ cursor: onSeek ? 'pointer' : undefined }}
      />
      {getPlayhead && <div ref={headRef} aria-hidden className="bg-foreground pointer-events-none absolute top-0 left-0 h-[calc(100%-22px)] w-0.5 opacity-0" />}
      {hover && (
        <div className="bg-popover pointer-events-none absolute top-2 -translate-x-1/2 rounded-md border px-2 py-1 text-[11px] shadow" style={{ left: hover.x }}>
          <div className="font-medium">
            {formatTime(hover.p.start)}–{formatTime(hover.p.end)} · {hover.p.score}
          </div>
          <div className="text-muted-foreground">
            pitch {Math.round(hover.p.pitch * 100)}% · timing {Math.round(hover.p.lagMs)} ms · sung {Math.round(hover.p.coverage * 100)}%
          </div>
        </div>
      )}
    </div>
  )
}
