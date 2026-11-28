import type { LucideIcon } from 'lucide-react'

/** Clearly-labelled stand-in for a screen that hasn't been built yet. */
export function PlaceholderScreen({
  icon: Icon,
  title,
  phase,
  children,
}: {
  icon: LucideIcon
  title: string
  phase: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="mx-auto flex h-full max-w-3xl flex-col items-center justify-center gap-5 px-8 text-center">
      <span className="bg-primary/12 ring-primary/30 flex size-16 items-center justify-center rounded-2xl ring-1">
        <Icon className="text-primary size-7" strokeWidth={1.6} />
      </span>
      <div className="space-y-2">
        <p className="text-accent font-mono text-[11px] uppercase tracking-[0.18em]">Placeholder · {phase}</p>
        <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
      </div>
      <div className="text-muted-foreground max-w-xl text-sm leading-relaxed">{children}</div>
    </div>
  )
}
