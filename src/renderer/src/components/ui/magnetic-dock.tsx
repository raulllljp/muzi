/* Magnetic Dock — adapted for Muzi from Motiq's Magnetic Dock
   (https://motiq.dev/components/magnetic-dock, via 21st.dev @rmahammad). MIT licensed.

   Muzi changes:
   - colours come from Muzi's design tokens (see --motiq-* in globals.css)
     instead of an injected <style> block;
   - `activeId` marks the current screen (aria-current + indicator dot);
   - the tall hover area above the bar is click-through, so it never blocks
     the page behind it;
   - idle wave off by default (a constantly moving dock distracts from reading);
   - SSR/hydration helpers removed (desktop app, client-only rendering). */

import * as React from 'react'
import { cn } from '@/lib/utils'

function useReducedMotion(): boolean {
  const [reduced, setReduced] = React.useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  React.useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = (e: MediaQueryListEvent): void => setReduced(e.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  return reduced
}

function useTabVisible(): boolean {
  const [visible, setVisible] = React.useState(true)
  React.useEffect(() => {
    const onVis = (): void => setVisible(document.visibilityState !== 'hidden')
    onVis()
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [])
  return visible
}

export interface DockItem {
  id: string
  /** Accessible name and tooltip text */
  label: string
  icon?: React.ReactNode
  /** Two-stop gradient for the tile */
  tint?: [string, string]
  /** Extra accessible description, e.g. the keyboard shortcut */
  hint?: string
}

export interface MagneticDockProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'onSelect'> {
  items: DockItem[]
  /** The current item: gets aria-current and an indicator dot */
  activeId?: string
  /** σ of the shared gaussian attraction field, px */
  magnetRadius?: number
  maxScale?: number
  lift?: number
  stiffness?: number
  damping?: number
  idleWave?: boolean
  tooltip?: boolean
  onSelect?: (id: string) => void
  reducedMotion?: boolean
}

interface Spring {
  x: number
  v: number
}
const mkSpring = (x = 0): Spring => ({ x, v: 0 })

/** Semi-implicit Euler spring with substeps: stable at low or irregular frame rates. */
function spring(s: Spring, target: number, k: number, c: number, dt: number): number {
  const n = dt > 0.012 ? Math.ceil(dt / 0.008) : 1
  const h = dt / n
  for (let i = 0; i < n; i++) {
    s.v += (-k * (s.x - target) - c * s.v) * h
    s.x += s.v * h
  }
  return s.x
}
const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v)

const ACCENT = 'var(--motiq-accent)'
const CYAN = 'var(--motiq-secondary-accent)'
const FG = 'var(--motiq-fg)'
const TINTS: ReadonlyArray<[string, string]> = [
  [ACCENT, CYAN],
  [CYAN, `color-mix(in oklab, ${CYAN} 40%, ${ACCENT})`],
  [`color-mix(in oklab, ${ACCENT} 70%, ${FG})`, ACCENT],
  ['var(--motiq-success)', CYAN],
  [ACCENT, `color-mix(in oklab, ${ACCENT} 45%, ${CYAN})`],
]

const LIFT_K = 360
const LIFT_C = 22
const DRIFT = 0.13
const DRIFT_K = 300
const DRIFT_C = 20
const TIP_K = 340
const TIP_C = 26
const VERTICAL_REACH = 220

interface Base {
  x: number
  y: number
}

/**
 * A launcher dock whose icons live inside one shared gaussian attraction field,
 * so neighbours cascade and the bar reads as liquid under a magnet. One rAF
 * loop, transform-only; base positions come from offsetLeft (transform-immune).
 */
export function MagneticDock({
  items,
  activeId,
  magnetRadius = 78,
  maxScale = 1.5,
  lift = 24,
  stiffness = 420,
  damping = 26,
  idleWave = false,
  tooltip = true,
  onSelect,
  reducedMotion,
  className,
  style,
  ...props
}: MagneticDockProps): React.JSX.Element {
  const rootRef = React.useRef<HTMLDivElement | null>(null)
  const barRef = React.useRef<HTMLDivElement | null>(null)
  const tipRef = React.useRef<HTMLDivElement | null>(null)
  const iconsRef = React.useRef<Array<HTMLButtonElement | null>>([])
  const basesRef = React.useRef<Base[]>([])
  const pointerRef = React.useRef({ x: -1e4, y: -1e4, inside: false })
  const focusRef = React.useRef(-1)

  const systemReduced = useReducedMotion()
  const staticMode = reducedMotion === true || systemReduced
  const tabVisible = useTabVisible()
  const animate = !staticMode && tabVisible

  const count = items.length
  const labels = items.map((i) => i.label).join('\u0000')
  const params = React.useRef({ magnetRadius, maxScale, lift, stiffness, damping, idleWave, tooltip })
  params.current = { magnetRadius, maxScale, lift, stiffness, damping, idleWave, tooltip }

  React.useEffect(() => {
    const bar = barRef.current
    if (!bar) return
    const measure = (): void => {
      const bx = bar.offsetLeft
      const by = bar.offsetTop
      basesRef.current = iconsRef.current
        .slice(0, count)
        .map((el) => (el ? { x: bx + el.offsetLeft + el.offsetWidth / 2, y: by + el.offsetTop + el.offsetHeight / 2 } : { x: 0, y: 0 }))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(bar)
    if (rootRef.current) ro.observe(rootRef.current)
    return () => ro.disconnect()
  }, [count, labels])

  React.useEffect(() => {
    const root = rootRef.current
    if (!root) return
    if (!animate) {
      iconsRef.current.forEach((el) => {
        if (el) el.style.transform = ''
      })
      if (tipRef.current) tipRef.current.style.opacity = '0'
      return
    }

    const states = Array.from({ length: count }, () => ({ s: mkSpring(1), y: mkSpring(0), dx: mkSpring(0) }))
    const tipX = mkSpring(0)
    const tipO = mkSpring(0)
    let idleT = 3
    let raf = 0
    let last = performance.now()
    let settledFrames = 0

    const frame = (now: number): void => {
      raf = requestAnimationFrame(frame)
      let dt = (now - last) / 1000
      last = now
      if (!(dt > 0) || dt > 0.05) dt = 0.016
      idleT += dt

      const cfg = params.current
      const bases = basesRef.current
      const p = pointerRef.current
      const w = root.clientWidth
      const grow = Math.max(0, cfg.maxScale - 1)
      const sigma = Math.max(8, cfg.magnetRadius)

      let px = -1e4
      let py = -1e4
      let amp = 0
      const fi = focusRef.current
      if (p.inside) {
        px = p.x
        py = p.y
        amp = 1
      } else if (fi >= 0 && bases[fi]) {
        px = bases[fi].x
        py = bases[fi].y
        amp = 1
      } else if (cfg.idleWave) {
        px = w / 2 + Math.sin(idleT * 0.55) * w * 0.34
        py = bases[0]?.y ?? root.clientHeight - 70
        amp = 0.42
      }

      // Muzi: when nothing is attracting and every spring has settled, skip work
      let moving = amp > 0
      let bestI = -1
      let bestInf = 0
      for (let i = 0; i < count; i++) {
        const b = bases[i]
        const el = iconsRef.current[i]
        const st = states[i]
        if (!b || !el || !st) continue
        const d = px - b.x
        const vert = Math.max(0, 1 - Math.abs(py - b.y) / VERTICAL_REACH)
        const inf = Math.exp(-(d * d) / (2 * sigma * sigma)) * amp * vert
        if (inf > bestInf) {
          bestInf = inf
          bestI = i
        }
        spring(st.s, 1 + grow * inf, cfg.stiffness, cfg.damping, dt)
        spring(st.y, -cfg.lift * inf, LIFT_K, LIFT_C, dt)
        spring(st.dx, d * DRIFT * inf, DRIFT_K, DRIFT_C, dt)
        if (Math.abs(st.s.v) + Math.abs(st.y.v) + Math.abs(st.dx.v) > 0.01 || Math.abs(st.s.x - 1) > 0.001) moving = true
        el.style.transform = `translate3d(${st.dx.x.toFixed(2)}px,${st.y.x.toFixed(2)}px,0) scale(${st.s.x.toFixed(3)})`
      }
      settledFrames = moving ? 0 : settledFrames + 1

      const tip = tipRef.current
      if (tip) {
        const showTip = cfg.tooltip && (p.inside || fi >= 0) && bestInf > 0.55 && bestI >= 0
        if (showTip) {
          const next = items[bestI]?.label ?? ''
          if (tip.textContent !== next) tip.textContent = next
          spring(tipX, bases[bestI]!.x, TIP_K, TIP_C, dt)
        }
        spring(tipO, showTip ? 1 : 0, 220, 24, dt)
        const o = clamp(tipO.x, 0, 1)
        const tb = bestI >= 0 ? bases[bestI] : undefined
        if (o > 0.01 && tb) {
          const ty = tb.y - 72 - states[bestI]!.y.x * -0.4 - 18 * o
          tip.style.opacity = o.toFixed(3)
          tip.style.transform = `translate3d(${(tipX.x - tip.offsetWidth / 2).toFixed(1)}px,${ty.toFixed(1)}px,0)`
        } else {
          tip.style.opacity = '0'
        }
      }
      // Idle: stop the loop until the pointer or focus returns
      if (settledFrames > 30 && !cfg.idleWave) {
        cancelAnimationFrame(raf)
        raf = 0
      }
    }
    const wake = (): void => {
      if (!raf) {
        last = performance.now()
        settledFrames = 0
        raf = requestAnimationFrame(frame)
      }
    }
    root.addEventListener('pointermove', wake)
    root.addEventListener('focusin', wake)
    raf = requestAnimationFrame(frame)
    return () => {
      cancelAnimationFrame(raf)
      root.removeEventListener('pointermove', wake)
      root.removeEventListener('focusin', wake)
    }
  }, [animate, count, items])

  const track = React.useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const root = rootRef.current
    if (!root) return
    const r = root.getBoundingClientRect()
    pointerRef.current = { x: e.clientX - r.left, y: e.clientY - r.top, inside: true }
  }, [])
  const release = React.useCallback(() => {
    pointerRef.current = { x: -1e4, y: -1e4, inside: false }
  }, [])

  return (
    <div
      ref={rootRef}
      data-motion={staticMode ? 'static' : 'animated'}
      // Muzi: the tall hover zone is click-through; only the bar takes clicks
      className={cn('pointer-events-none relative w-full select-none', className)}
      style={{ touchAction: 'pan-y', ...style }}
      onPointerMove={track}
      onPointerDown={track}
      onPointerLeave={release}
      onPointerCancel={release}
      {...props}
    >
      <div className="flex w-full justify-center px-3 pb-3 pt-24">
        <div
          ref={barRef}
          onPointerLeave={release}
          className="pointer-events-auto relative flex max-w-full items-end justify-center gap-3.5 rounded-[22px] border border-[var(--motiq-border)] px-[18px] py-3 backdrop-blur-[14px]"
          style={{
            background: 'color-mix(in oklab, var(--motiq-surface) 72%, transparent)',
            boxShadow: '0 18px 50px -18px color-mix(in oklab, var(--motiq-accent) 35%, transparent)',
          }}
        >
          {items.map((item, i) => {
            const [a, b] = item.tint ?? TINTS[i % TINTS.length]!
            const active = item.id === activeId
            return (
              <button
                key={item.id}
                type="button"
                ref={(el) => {
                  iconsRef.current[i] = el
                }}
                data-dock-item={item.id}
                aria-label={item.hint ? `${item.label} (${item.hint})` : item.label}
                aria-current={active ? 'page' : undefined}
                title={item.hint ? `${item.label}  ·  ${item.hint}` : item.label}
                onClick={() => onSelect?.(item.id)}
                onFocus={() => {
                  focusRef.current = i
                }}
                onBlur={() => {
                  if (focusRef.current === i) focusRef.current = -1
                }}
                className={cn(
                  'relative grid h-[52px] w-[52px] shrink-0 origin-bottom place-items-center rounded-[14px]',
                  'cursor-pointer border-0 p-0 text-[15px] font-bold',
                  '[&_svg]:h-6 [&_svg]:w-6',
                  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-[var(--motiq-accent)]',
                  !active && 'opacity-80 saturate-[0.75]',
                  staticMode &&
                    'transition-transform duration-150 ease-[cubic-bezier(0.2,0,0,1)] hover:-translate-y-2 hover:scale-[1.14] focus-visible:-translate-y-2 focus-visible:scale-[1.14]',
                )}
                style={{
                  color: 'var(--motiq-on-tile)',
                  backgroundImage: `linear-gradient(140deg, ${a}, ${b})`,
                  boxShadow: `inset 0 1px 0 color-mix(in oklab, ${FG} 22%, transparent), 0 8px 20px -8px color-mix(in oklab, ${a} 60%, transparent)`,
                  willChange: 'transform',
                }}
              >
                {item.icon ?? <span aria-hidden="true">{item.label.slice(0, 1).toUpperCase()}</span>}
                {/* Muzi: current-screen indicator */}
                {active && <span aria-hidden className="absolute -bottom-2 left-1/2 size-1.5 -translate-x-1/2 rounded-full bg-[var(--motiq-fg)]" />}
              </button>
            )
          })}
        </div>
      </div>

      {tooltip && !staticMode ? (
        <div
          ref={tipRef}
          aria-hidden="true"
          className="pointer-events-none absolute left-0 top-0 z-20 whitespace-nowrap rounded-lg px-[11px] py-[5px] text-xs font-semibold opacity-0"
          style={{ background: 'var(--motiq-fg)', color: 'var(--motiq-bg)', transform: 'translate3d(-999px,-999px,0)', willChange: 'transform, opacity' }}
        />
      ) : null}
    </div>
  )
}

export default MagneticDock
