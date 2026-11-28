import { cn } from '@/lib/utils'

/**
 * INTERIM ambient background: three slowly drifting blurred gradients.
 * GPU-composited (transform only) and paused when `calm` is set, e.g. in
 * the Studio where the pitch graph gets all the rendering budget.
 * Candidate for a 21st.dev aurora/shader component in Phase 6.
 */
export function AuroraBackground({ calm = false }: { calm?: boolean }): React.JSX.Element {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      <style>{`
        @keyframes muzi-drift-a { 0%,100% { transform: translate(-10%, -10%) scale(1) } 50% { transform: translate(8%, 6%) scale(1.15) } }
        @keyframes muzi-drift-b { 0%,100% { transform: translate(10%, 10%) scale(1.1) } 50% { transform: translate(-6%, -4%) scale(0.95) } }
        @keyframes muzi-drift-c { 0%,100% { transform: translate(0, 12%) scale(1) } 50% { transform: translate(-10%, -6%) scale(1.2) } }
      `}</style>
      {(
        [
          ['var(--aurora-1)', 'left-[-15%] top-[-25%] size-[70vmax]', 'muzi-drift-a 28s'],
          ['var(--aurora-2)', 'right-[-20%] top-[10%] size-[60vmax]', 'muzi-drift-b 34s'],
          ['var(--aurora-3)', 'left-[20%] bottom-[-35%] size-[55vmax]', 'muzi-drift-c 40s'],
        ] as const
      ).map(([color, pos, anim]) => (
        <div
          key={anim}
          className={cn('absolute rounded-full blur-[90px] will-change-transform transition-opacity duration-700', pos, calm && 'opacity-30')}
          style={{
            background: `radial-gradient(circle at center, ${color}, transparent 65%)`,
            animation: `${anim} ease-in-out infinite`,
            animationPlayState: calm ? 'paused' : 'running',
          }}
        />
      ))}
      {/* Fine grain keeps large gradients from banding */}
      <div className="absolute inset-0 opacity-[0.035] [background-image:radial-gradient(oklch(1_0_0)_0.5px,transparent_0.5px)] [background-size:3px_3px]" />
    </div>
  )
}
