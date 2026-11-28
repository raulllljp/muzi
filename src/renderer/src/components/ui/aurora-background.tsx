/* Aurora Background — adapted for Muzi from "Aurora Background" by pulkitxm
   (21st.dev, https://21st.dev/@pulkitxm/components/aurora-background).
   No licence is stated by the author; kept here with attribution.

   Muzi changes (the original repaints a full-resolution canvas 7× per frame
   at 60 fps, forever):
   - draws at 1/4 resolution and lets CSS scale it up (soft gradients look
     identical), capped at 30 fps;
   - `paused` freezes it (the Studio gives all rendering time to the pitch graph);
   - stops when the window is hidden; reduced-motion users get one still frame;
   - colours come from Muzi's --aurora-1/2/3 tokens, so it follows light/dark. */

import { useEffect, useRef } from 'react'
import { cn } from '@/lib/utils'

const SCALE = 0.25
const FRAME_MS = 1000 / 30

function tokenColors(): [string, string, string] {
  const s = getComputedStyle(document.documentElement)
  const v = (n: string): string => s.getPropertyValue(n).trim() || 'transparent'
  return [v('--aurora-1'), v('--aurora-2'), v('--aurora-3')]
}

export function AuroraBackground({
  className,
  speed = 0.35,
  blobCount = 5,
  paused = false,
}: {
  className?: string
  /** Animation speed (the original's default is 1; Muzi uses a calmer 0.35) */
  speed?: number
  blobCount?: number
  paused?: boolean
}): React.JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const timeRef = useRef(0)
  const pausedRef = useRef(paused)
  pausedRef.current = paused

  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return

    let colors = tokenColors()
    const palette = (): [string, string, string][] => [
      [colors[0], colors[2], 'transparent'],
      [colors[1], 'transparent', 'transparent'],
    ]

    const resize = (): void => {
      canvas.width = Math.max(1, Math.round(canvas.offsetWidth * SCALE))
      canvas.height = Math.max(1, Math.round(canvas.offsetHeight * SCALE))
      draw()
    }

    function draw(): void {
      const t = timeRef.current
      const w = canvas!.width
      const h = canvas!.height
      const pal = palette()
      ctx!.clearRect(0, 0, w, h)
      for (let i = 0; i < blobCount; i++) {
        const [c1, c2, c3] = pal[i % pal.length]!
        const phase = (i / blobCount) * Math.PI * 2 + t
        const x = w / 2 + Math.sin(phase) * (w * 0.2) + Math.cos(t * 0.5) * (w * 0.1)
        const y = h / 2 + Math.cos(phase * 0.7) * (h * 0.2) + Math.sin(t * 0.3) * (h * 0.1)
        const g = ctx!.createRadialGradient(x, y, 0, x, y, Math.max(w, h) * 0.4)
        g.addColorStop(0, c1)
        g.addColorStop(0.5, c2)
        g.addColorStop(1, c3)
        ctx!.fillStyle = g
        ctx!.fillRect(0, 0, w, h)
      }
      ctx!.globalCompositeOperation = 'screen'
      for (let i = 0; i < 2; i++) {
        const layer = pal[i]!
        const phase = (i / 2) * Math.PI + t * 0.8
        const x = w / 2 + Math.sin(phase * 1.2) * (w * 0.15)
        const y = h / 2 + Math.cos(phase * 0.9) * (h * 0.15)
        const g = ctx!.createRadialGradient(x, y, 0, x, y, Math.max(w, h) * 0.35)
        g.addColorStop(0, layer[0])
        g.addColorStop(1, 'transparent')
        ctx!.fillStyle = g
        ctx!.fillRect(0, 0, w, h)
      }
      ctx!.globalCompositeOperation = 'source-over'
    }

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    let raf = 0
    let last = 0
    const loop = (now: number): void => {
      raf = requestAnimationFrame(loop)
      if (pausedRef.current || reduced.matches || document.visibilityState === 'hidden') return
      if (now - last < FRAME_MS) return
      const dt = last ? Math.min(0.1, (now - last) / 1000) : 0
      last = now
      timeRef.current += dt * 0.6 * speed
      draw()
    }

    const ro = new ResizeObserver(resize)
    ro.observe(canvas)
    // Theme switch: re-read the colour tokens
    const mo = new MutationObserver(() => {
      colors = tokenColors()
      draw()
    })
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    resize()
    raf = requestAnimationFrame(loop)
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      mo.disconnect()
    }
  }, [speed, blobCount])

  return (
    <div aria-hidden className={cn('pointer-events-none absolute inset-0 overflow-hidden', className)}>
      <canvas
        ref={canvasRef}
        data-testid="aurora"
        className={cn('absolute inset-0 size-full transition-opacity duration-700', paused && 'opacity-40')}
        style={{ imageRendering: 'auto' }}
      />
    </div>
  )
}

export default AuroraBackground
