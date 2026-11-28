import { useEffect, useRef } from 'react'
import { studio } from '@/audio/studio/StudioEngine'
import { viewRange } from '@/audio/studio/timeline'
import { drawStudioGraph, FUTURE_SEC, PAST_SEC, type GraphColors } from './drawStudioGraph'

function readColors(): GraphColors {
  const s = getComputedStyle(document.documentElement)
  const v = (n: string): string => s.getPropertyValue(n).trim()
  return { fg: v('--foreground'), muted: v('--muted-foreground'), ref: v('--ref-line'), user: v('--user-line'), on: v('--on-pitch'), sharp: v('--sharp'), flat: v('--flat'), card: v('--card') }
}

/**
 * The Studio's live pitch graph. Redraws on every animation frame from the
 * engine's buffers; React never re-renders it while singing.
 */
export function PitchGraph({ notation }: { notation: 'western' | 'sargam' }): React.JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const notationRef = useRef(notation)
  notationRef.current = notation

  useEffect(() => {
    const canvas = canvasRef.current!
    const g = canvas.getContext('2d', { alpha: true })!
    let colors = readColors()
    const mo = new MutationObserver(() => (colors = readColors()))
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    let lo = 55
    let hi = 72
    let raf = 0

    const frame = (): void => {
      raf = requestAnimationFrame(frame)
      const pitch = studio.pitch
      const snap = studio.getSnapshot()
      if (!pitch || (snap.status !== 'ready' && snap.status !== 'playing')) return
      const dpr = window.devicePixelRatio || 1
      const w = canvas.clientWidth
      const h = canvas.clientHeight
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr)
        canvas.height = Math.round(h * dpr)
      }
      g.setTransform(dpr, 0, 0, dpr, 0, 0)

      const heard = studio.getHeardPosition()
      const target = viewRange(studio.ref, (heard - PAST_SEC) / studio.hopSec, (heard + FUTURE_SEC) / studio.hopSec)
      if (target) {
        // Ease toward the new range so the view never jumps
        lo += (target.lo - lo) * 0.06
        hi += (target.hi - hi) * 0.06
      }
      const live = studio.live
      const fresh = performance.now() - live.lastVoiceAt < 150
      drawStudioGraph(g, {
        width: w, height: h, heardTime: heard, pitch, ref: studio.ref, user: studio.user, hopSec: studio.hopSec,
        lo, hi, notation: notationRef.current, octaveFree: snap.octaveFree,
        liveUser: fresh ? live.userMidi : NaN,
        liveRef: snap.status === 'playing' ? live.refMidi : NaN,
        loop: snap.loop, colors,
      })
    }
    raf = requestAnimationFrame(frame)
    return () => {
      cancelAnimationFrame(raf)
      mo.disconnect()
    }
  }, [])

  return <canvas ref={canvasRef} className="size-full" aria-label="Live pitch graph: the singer's line and yours" role="img" />
}
