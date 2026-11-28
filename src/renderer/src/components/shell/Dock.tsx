import { motion } from 'motion/react'
import { SCREENS, type ScreenId } from '@/app/screens'
import { cn } from '@/lib/utils'

/**
 * INTERIM floating dock (Phase 1). Functional and keyboard-accessible; its
 * visual design is expected to be replaced with a 21st.dev component you
 * choose in the Phase 6 visual pass.
 */
export function Dock({
  current,
  onNavigate,
}: {
  current: ScreenId
  onNavigate: (id: ScreenId) => void
}): React.JSX.Element {
  return (
    <nav
      aria-label="Main navigation"
      className="bg-glass pointer-events-auto flex items-center gap-1 rounded-2xl border p-1.5 shadow-[0_10px_40px_-10px_oklch(0_0_0/0.6)] backdrop-blur-xl"
    >
      {SCREENS.map((s) => {
        const active = s.id === current
        const Icon = s.icon
        return (
          <motion.button
            key={s.id}
            type="button"
            onClick={() => onNavigate(s.id)}
            aria-current={active ? 'page' : undefined}
            aria-label={`${s.label} (Ctrl+${s.shortcut})`}
            title={`${s.label}  ·  Ctrl+${s.shortcut}`}
            whileHover={{ y: -3, scale: 1.08 }}
            whileTap={{ scale: 0.94 }}
            transition={{ type: 'spring', stiffness: 420, damping: 24 }}
            className={cn(
              'relative flex h-12 w-14 flex-col items-center justify-center gap-0.5 rounded-xl text-[10px] font-medium',
              active ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {active && (
              <motion.span
                layoutId="dock-active"
                className="bg-primary/18 absolute inset-0 rounded-xl ring-1 ring-primary/40"
                transition={{ type: 'spring', stiffness: 380, damping: 30 }}
              />
            )}
            <Icon className={cn('relative size-[18px]', active && 'text-primary')} strokeWidth={1.8} />
            <span className="relative">{s.label}</span>
          </motion.button>
        )
      })}
    </nav>
  )
}
