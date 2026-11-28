import type { EngineState } from '@shared/ipc'
import { cn } from '@/lib/utils'
import { useEngineStatus } from '@/hooks/useEngineStatus'

const ENGINE_LABEL: Record<EngineState, string> = {
  stopped: 'Engine stopped',
  starting: 'Engine starting',
  ready: 'Engine ready',
  crashed: 'Engine error',
  unavailable: 'Engine missing',
}

const ENGINE_DOT: Record<EngineState, string> = {
  stopped: 'bg-muted-foreground',
  starting: 'bg-accent animate-pulse',
  ready: 'bg-on-pitch',
  crashed: 'bg-destructive',
  unavailable: 'bg-destructive',
}

/**
 * Custom title bar. The whole bar is a window drag handle; Windows draws its
 * native minimise / maximise / close buttons over the right ~140px.
 */
export function TitleBar({ title }: { title: string }): React.JSX.Element {
  const engine = useEngineStatus()
  return (
    <header
      className="drag relative z-30 flex shrink-0 items-center gap-3 pl-4 pr-[150px]"
      style={{ height: 'var(--titlebar-height)' }}
    >
      <div className="flex items-center gap-2">
        <span
          aria-hidden
          className="size-4 rounded-full bg-[conic-gradient(from_200deg,var(--primary),var(--accent),var(--primary))] shadow-[0_0_12px_var(--primary)]"
        />
        <span className="text-sm font-semibold tracking-tight">Muzi</span>
      </div>
      <span className="text-muted-foreground/70 text-xs">/</span>
      <span className="text-muted-foreground text-xs">{title}</span>

      <div
        className="text-muted-foreground ml-auto flex items-center gap-2 text-[11px]"
        title={engine.detail ?? ENGINE_LABEL[engine.state]}
        role="status"
      >
        <span className={cn('size-1.5 rounded-full', ENGINE_DOT[engine.state])} />
        {ENGINE_LABEL[engine.state]}
      </div>
    </header>
  )
}
