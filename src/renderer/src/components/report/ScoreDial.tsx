import { useEffect, useRef } from 'react'
import { animate, motion, useMotionValue, useTransform } from 'motion/react'

/** Animated circular score (0–100) with a count-up number. Respects reduced motion via MotionConfig. */
export function ScoreDial({ score, size = 168 }: { score: number; size?: number }): React.JSX.Element {
  const value = useMotionValue(0)
  const numberRef = useRef<HTMLSpanElement>(null)
  const r = size / 2 - 10
  const circ = 2 * Math.PI * r
  const dash = useTransform(value, (v) => `${(v / 100) * circ} ${circ}`)

  useEffect(() => {
    const controls = animate(value, score, { duration: 1.4, ease: [0.22, 1, 0.36, 1] })
    const unsub = value.on('change', (v) => {
      if (numberRef.current) numberRef.current.textContent = String(Math.round(v))
    })
    return () => {
      controls.stop()
      unsub()
    }
  }, [score, value])

  const color = score >= 85 ? 'var(--on-pitch)' : score >= 70 ? 'var(--accent)' : score >= 50 ? 'var(--user-line)' : 'var(--sharp)'

  return (
    <div className="relative" style={{ width: size, height: size }} role="img" aria-label={`Melody Match score ${score} out of 100`}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--muted)" strokeWidth={10} />
        <motion.circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={10}
          strokeLinecap="round"
          style={{ strokeDasharray: dash, filter: `drop-shadow(0 0 10px ${color})` }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span ref={numberRef} data-testid="report-score" className="font-mono text-5xl font-semibold tabular-nums">
          0
        </span>
        <span className="text-muted-foreground text-[10px] uppercase tracking-[0.16em]">Melody Match</span>
      </div>
    </div>
  )
}
