/* Voice Orb — adapted for Muzi from "Voice Orb" by sarmaasis (Caliper UI,
   caliperui.site, via 21st.dev https://21st.dev/@sarmaasis/components/voice-orb).

   Muzi changes:
   - driven by a real input level (`getLevel`, 0..1) instead of a simulated sine;
   - controlled `mode` (idle / listening / singing) owned by the parent;
   - colours from Muzi's tokens (primary/accent) instead of fixed indigo/fuchsia;
   - the animation loop stops once the orb has settled while idle;
   - a live status line (e.g. the note being sung) can be written by the parent
     without re-rendering, via `statusRef`. */

import { useEffect, useRef } from 'react'
import { cn } from '@/lib/utils'

export type OrbMode = 'idle' | 'listening' | 'singing'

const BARS = 28

export function VoiceOrb({
  mode,
  getLevel,
  onToggle,
  label,
  hint,
  statusRef,
  className,
}: {
  mode: OrbMode
  /** Current input level 0..1, read every animation frame */
  getLevel: () => number
  onToggle: () => void
  label: string
  hint: string
  /** Optional element the parent updates per frame (e.g. "A3 · 220 Hz") */
  statusRef?: React.RefObject<HTMLParagraphElement | null>
  className?: string
}): React.JSX.Element {
  const root = useRef<HTMLDivElement>(null)
  const getLevelRef = useRef(getLevel)
  getLevelRef.current = getLevel

  // The level is written straight to CSS variables, so the animation never re-renders React.
  useEffect(() => {
    const el = root.current
    if (!el) return
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
    let raf = 0
    let level = 0
    const start = performance.now()
    const loop = (now: number): void => {
      const t = (now - start) / 1000
      const target = mode === 'idle' ? 0 : Math.min(1, Math.max(0, getLevelRef.current()))
      level += ((reduce ? (mode === 'idle' ? 0 : 0.4) : target) - level) * 0.18
      el.style.setProperty('--lvl', level.toFixed(3))
      for (let i = 0; i < BARS; i++) {
        const wave = Math.abs(Math.sin(t * (mode === 'singing' ? 6 : 3) + i * 0.55)) * 0.7 + 0.3
        el.style.setProperty(`--b${i}`, (0.08 + level * wave * 0.92).toFixed(3))
      }
      // Muzi: at rest while idle → stop until the mode changes
      if (mode === 'idle' && level < 0.002) {
        el.style.setProperty('--lvl', '0')
        return
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [mode])

  const orbGradient = 'linear-gradient(135deg, var(--accent), var(--primary) 55%, oklch(0.62 0.22 330))'

  return (
    <div ref={root} className={cn('flex w-full max-w-md flex-col items-center text-center text-foreground [--lvl:0]', className)}>
      <button
        type="button"
        onClick={onToggle}
        aria-pressed={mode !== 'idle'}
        aria-label={mode === 'idle' ? `${label}. Press to start the microphone` : `${label}. Press to stop`}
        className="group relative grid size-56 place-items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-background"
      >
        <span aria-hidden="true" className="absolute inset-0 rounded-full opacity-30 blur-2xl" style={{ backgroundImage: orbGradient, transform: 'scale(calc(0.8 + var(--lvl) * 0.45))' }} />
        <span aria-hidden="true" className="absolute inset-4 rounded-full border border-foreground/10" style={{ transform: 'scale(calc(1 + var(--lvl) * 0.12))', opacity: 'calc(0.3 + var(--lvl))' }} />
        <span aria-hidden="true" className="absolute inset-9 rounded-full border border-foreground/15" style={{ transform: 'scale(calc(1 + var(--lvl) * 0.2))' }} />
        <span
          aria-hidden="true"
          className="relative size-32 rounded-full shadow-xl ring-1 ring-white/20 transition-[filter] duration-500 group-hover:brightness-110"
          style={{
            backgroundImage: orbGradient,
            boxShadow: '0 20px 50px -15px var(--primary)',
            transform: 'scale(calc(1 + var(--lvl) * 0.16))',
            filter: mode === 'idle' ? 'saturate(0.35) brightness(0.9)' : undefined,
          }}
        >
          <span className="absolute inset-0 rounded-full bg-[radial-gradient(circle_at_30%_25%,rgba(255,255,255,0.55),transparent_45%)]" />
        </span>
      </button>

      <div className="mt-8 flex h-10 items-center gap-[3px]" aria-hidden="true">
        {Array.from({ length: BARS }, (_, i) => (
          <span
            key={i}
            className={cn('w-[3px] origin-center rounded-full transition-colors duration-500', mode === 'idle' ? 'bg-muted-foreground/30' : 'bg-foreground/70')}
            style={{ height: 40, transform: `scaleY(var(--b${i}, 0.08))` }}
          />
        ))}
      </div>

      <p role="status" className="mt-6 text-base font-medium" data-testid="orb-label">
        {label}
      </p>
      <p ref={statusRef} className="text-muted-foreground mt-1 min-h-5 font-mono text-sm tabular-nums" data-testid="orb-status">
        {hint}
      </p>
    </div>
  )
}

export default VoiceOrb
