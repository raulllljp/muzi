/* Coverflow Carousel — adapted for Muzi from the 21st.dev "Coverflow Carousel"
   component (pasted prompt). No licence stated by the author; attribution kept.

   Muzi changes:
   - slides render any cover node (Muzi's album art / fallback tile) instead of
     remote image URLs, so it works offline;
   - `onActivate`: click the centred cover or press Enter to open it; clicking a
     side cover brings it to the centre; a drag never counts as a click;
   - looping only with 4+ slides (a ring of 2–3 looks odd);
   - caption fade via Motion (the original used a Tailwind plugin Muzi lacks). */

import * as React from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'

export interface CoverflowSlide {
  id: string
  cover: React.ReactNode
  title?: string
  subtitle?: string
  meta?: { label: string; value: string }[]
}

export interface CoverflowCarouselProps {
  slides: CoverflowSlide[]
  rotate?: number
  depth?: number
  perspective?: number
  falloff?: number
  fade?: number
  cardWidth?: string
  gap?: number
  loop?: boolean
  showCaption?: boolean
  showNavigation?: boolean
  label?: string
  className?: string
  cardClassName?: string
  /** Called with the slide index when the centred cover is clicked or Enter is pressed */
  onActivate?: (index: number) => void
  /** Short call to action shown under the caption, e.g. "Click to practise" */
  actionHint?: string
}

export function CoverflowCarousel({
  slides,
  rotate = 44,
  depth = 0.6,
  perspective = 3,
  falloff = 0.56,
  fade = 0.1,
  cardWidth = 'clamp(148px, 22vw, 260px)',
  gap = 0.05,
  loop: loopProp = true,
  showCaption = false,
  showNavigation = false,
  label = 'Cover carousel',
  className,
  cardClassName,
  onActivate,
  actionHint,
}: CoverflowCarouselProps): React.JSX.Element {
  const count = slides.length
  const loop = loopProp && count >= 4

  const frameRef = React.useRef<HTMLDivElement>(null)
  const cardRefs = React.useRef<(HTMLDivElement | null)[]>([])
  /** Fractional card index at the centre: the single source of truth. */
  const posRef = React.useRef(0)
  const targetRef = React.useRef(0)
  const widthRef = React.useRef(0)
  const rafRef = React.useRef<number | null>(null)
  const dragRef = React.useRef<{ id: number; x: number; pos: number; v: number; t: number; moved: boolean } | null>(null)
  const [selected, setSelected] = React.useState(0)

  const indexAt = React.useCallback((pos: number) => ((Math.round(pos) % count) + count) % count, [count])

  // Paint straight to the DOM: sixty state updates a second would re-render every card.
  const paint = React.useCallback(() => {
    const width = widthRef.current
    if (!width) return
    const pitch = width * (1 + gap)
    const pos = posRef.current
    cardRefs.current.forEach((card, index) => {
      if (!card) return
      let offset = index - pos
      if (loop) {
        offset = ((offset % count) + count) % count
        if (offset > count / 2) offset -= count
      }
      const distance = Math.abs(offset)
      const ramp = Math.pow(distance, falloff)
      const tilt = Math.min(rotate * ramp, 82) * Math.sign(offset)
      card.style.transform = `translateX(calc(-50% + ${offset * pitch}px)) translateZ(${-depth * width * ramp}px) rotateY(${-tilt}deg)`
      const edge = loop ? Math.min(1, Math.max(0, count / 2 - distance)) : 1
      card.style.opacity = String(Math.max(0, 1 - fade * distance) * edge)
      card.style.zIndex = String(100 - Math.round(distance))
    })
  }, [count, depth, fade, falloff, gap, loop, rotate])

  const settle = React.useCallback(
    (target: number) => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
      targetRef.current = target
      setSelected(indexAt(target))
      const step = (): void => {
        const remaining = target - posRef.current
        if (Math.abs(remaining) < 0.0004) {
          posRef.current = target
          paint()
          rafRef.current = null
          return
        }
        posRef.current += remaining * 0.16
        paint()
        rafRef.current = requestAnimationFrame(step)
      }
      rafRef.current = requestAnimationFrame(step)
    },
    [indexAt, paint],
  )

  const clamp = React.useCallback((pos: number) => (loop ? pos : Math.max(0, Math.min(count - 1, pos))), [count, loop])
  const goTo = React.useCallback(
    (index: number) => {
      const target = loop ? index + Math.round((targetRef.current - index) / count) * count : index
      settle(clamp(target))
    },
    [clamp, count, loop, settle],
  )
  const nudge = React.useCallback((by: number) => settle(clamp(Math.round(targetRef.current) + by)), [clamp, settle])

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    targetRef.current = posRef.current
    dragRef.current = { id: event.pointerId, x: event.clientX, pos: posRef.current, v: 0, t: performance.now(), moved: false }
  }

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current
    if (!drag || drag.id !== event.pointerId) return
    const pitch = widthRef.current * (1 + gap)
    if (!pitch) return
    if (Math.abs(event.clientX - drag.x) > 4) drag.moved = true
    const now = performance.now()
    const previous = posRef.current
    posRef.current = clamp(drag.pos - (event.clientX - drag.x) / pitch)
    drag.v = ((posRef.current - previous) / Math.max(now - drag.t, 1)) * 1000
    drag.t = now
    const index = indexAt(posRef.current)
    if (index !== selected) setSelected(index)
    paint()
  }

  const endDrag = (event: React.PointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current
    if (!drag || drag.id !== event.pointerId) return
    dragRef.current = null
    if (!drag.moved) {
      // A click, not a drag: which cover was under the pointer?
      const hit = (document.elementFromPoint(event.clientX, event.clientY) as HTMLElement | null)?.closest<HTMLElement>('[data-cf-index]')
      const index = hit ? Number(hit.dataset.cfIndex) : -1
      settle(Math.round(posRef.current))
      if (index >= 0) {
        if (index === indexAt(posRef.current)) onActivate?.(index)
        else goTo(index)
      }
      return
    }
    const carried = Math.max(-2, Math.min(2, drag.v * 0.18))
    settle(clamp(Math.round(posRef.current + carried)))
  }

  React.useLayoutEffect(() => {
    const frame = frameRef.current
    if (!frame) return
    const measure = (): void => {
      const card = cardRefs.current[0]
      if (!card) return
      widthRef.current = card.offsetWidth
      paint()
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(frame)
    return () => observer.disconnect()
  }, [paint, count])

  React.useEffect(
    () => () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
    },
    [],
  )

  const active = slides[selected]

  return (
    <div className={cn('w-full', className)} style={{ ['--cf-card' as string]: cardWidth }} role="region" aria-roledescription="carousel" aria-label={label}>
      <div className="relative">
        <div
          ref={frameRef}
          tabIndex={0}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onKeyDown={(event) => {
            if (event.key === 'ArrowLeft') {
              event.preventDefault()
              event.stopPropagation()
              nudge(-1)
            } else if (event.key === 'ArrowRight') {
              event.preventDefault()
              event.stopPropagation()
              nudge(1)
            } else if (event.key === 'Enter') {
              event.preventDefault()
              onActivate?.(selected)
            }
          }}
          className="cursor-grab overflow-hidden rounded-2xl py-8 outline-none ring-ring focus-visible:ring-2 active:cursor-grabbing"
          style={{ perspective: `calc(var(--cf-card) * ${perspective})`, touchAction: 'pan-y' }}
        >
          <div className="relative select-none" style={{ height: 'var(--cf-card)', transformStyle: 'preserve-3d' }}>
            {slides.map((slide, index) => (
              <div
                key={slide.id}
                ref={(node) => {
                  cardRefs.current[index] = node
                }}
                data-cf-index={index}
                role="group"
                aria-roledescription="slide"
                aria-label={`${slide.title ?? ''} (${index + 1} of ${count})`}
                className={cn('bg-muted absolute left-1/2 top-0 aspect-square overflow-hidden rounded-2xl shadow-xl will-change-transform', cardClassName)}
                style={{ width: 'var(--cf-card)' }}
              >
                {slide.cover}
              </div>
            ))}
          </div>
        </div>

        {showNavigation && count > 1 && (
          <>
            <button
              type="button"
              aria-label="Previous"
              onClick={() => nudge(-1)}
              className="bg-background/70 text-foreground hover:bg-background absolute left-3 top-1/2 z-[200] -translate-y-1/2 rounded-full p-2 backdrop-blur transition"
            >
              <ChevronLeft className="size-5" />
            </button>
            <button
              type="button"
              aria-label="Next"
              onClick={() => nudge(1)}
              className="bg-background/70 text-foreground hover:bg-background absolute right-3 top-1/2 z-[200] -translate-y-1/2 rounded-full p-2 backdrop-blur transition"
            >
              <ChevronRight className="size-5" />
            </button>
          </>
        )}
      </div>

      {showCaption && active?.title && (
        <AnimatePresence mode="wait">
          <motion.div
            key={active.id}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.2 }}
            className="mt-1 flex flex-col items-center px-6 text-center"
            data-testid="coverflow-caption"
          >
            <p className="text-foreground text-[15px] font-semibold tracking-tight">{active.title}</p>
            {active.subtitle && <p className="text-muted-foreground mt-0.5 text-[13px]">{active.subtitle}</p>}
            {active.meta && active.meta.length > 0 && (
              <dl className="mt-3 flex gap-5 text-[12px]">
                {active.meta.map((row) => (
                  <div key={row.label} className="flex gap-1.5">
                    <dt className="text-muted-foreground">{row.label}</dt>
                    <dd className="text-foreground font-medium">{row.value}</dd>
                  </div>
                ))}
              </dl>
            )}
            {actionHint && <p className="text-primary mt-2 text-[11px] font-medium">{actionHint}</p>}
          </motion.div>
        </AnimatePresence>
      )}
    </div>
  )
}

export default CoverflowCarousel
