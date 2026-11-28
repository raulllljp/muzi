import { useEffect, useRef } from 'react'
import { animate, useReducedMotion } from 'motion/react'

/** Counts up to `value` once when shown (respects reduced motion). */
export function NumberTicker({ value, decimals = 0, className }: { value: number; decimals?: number; className?: string }): React.JSX.Element {
  const ref = useRef<HTMLSpanElement>(null)
  const reduce = useReducedMotion()
  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (reduce) {
      el.textContent = value.toFixed(decimals)
      return
    }
    const c = animate(0, value, { duration: 1.1, ease: [0.22, 1, 0.36, 1], onUpdate: (v) => (el.textContent = v.toFixed(decimals)) })
    return () => c.stop()
  }, [value, decimals, reduce])
  return (
    <span ref={ref} className={className}>
      {(0).toFixed(decimals)}
    </span>
  )
}
