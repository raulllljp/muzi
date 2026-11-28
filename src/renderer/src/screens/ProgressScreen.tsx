import { useCallback, useEffect, useState } from 'react'
import { ChevronRight, Headphones, Trash2, TrendingUp } from 'lucide-react'
import type { SessionSummary } from '@shared/ipc'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { cn } from '@/lib/utils'
import { navigation, reportSelection } from '@/state/navigation'

const when = (ms: number): string => new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

/** Session history (trends and attempt comparison arrive in Phase 7). */
export function ProgressScreen(): React.JSX.Element {
  const [sessions, setSessions] = useState<SessionSummary[] | null>(null)
  const [toDelete, setToDelete] = useState<SessionSummary | null>(null)
  const refresh = useCallback(() => void window.muzi.sessions.list().then(setSessions), [])
  useEffect(refresh, [refresh])

  const best = new Map<string, number>()
  for (const s of sessions ?? []) best.set(s.songId, Math.max(best.get(s.songId) ?? 0, s.overall))

  return (
    <div className="h-full overflow-y-auto px-8 pt-5 pb-32">
      <div className="mx-auto max-w-3xl">
        <h1 className="text-2xl font-semibold tracking-tight">Progress</h1>
        <p className="text-muted-foreground mt-1 text-sm">Every scored take, newest first. Trends and side-by-side comparisons are coming next.</p>
        {sessions && sessions.length === 0 && (
          <div className="text-muted-foreground mt-16 flex flex-col items-center gap-2 text-sm">
            <TrendingUp className="size-6" />
            No scored takes yet. Sing a song in the Studio and press “Finish &amp; score”.
          </div>
        )}
        <ul className="mt-5 space-y-1.5" data-testid="session-list">
          {sessions?.map((s) => (
            <li key={s.id} className="group flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  reportSelection.set(s.id)
                  navigation.go('report')
                }}
                className="bg-card/60 hover:bg-secondary/70 flex min-w-0 flex-1 items-center gap-4 rounded-xl border px-4 py-3 text-left backdrop-blur-md transition-colors"
              >
                <span className={cn('w-10 font-mono text-xl font-semibold tabular-nums', s.overall >= 85 ? 'text-on-pitch' : s.overall >= 70 ? 'text-accent' : s.overall >= 50 ? 'text-user-line' : 'text-sharp')}>
                  {s.overall}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{s.songTitle}</span>
                  <span className="text-muted-foreground text-xs">
                    {when(s.startedAt)} · pitch {Math.round(s.pitch * 100)}% · timing {Math.round(s.timing * 100)}% · {Math.round(s.scoredSec)} s
                  </span>
                </span>
                {s.hasRecording && (
                  <span title="Has a voice recording" aria-label="Has a voice recording">
                    <Headphones className="text-muted-foreground size-3.5" />
                  </span>
                )}
                {best.get(s.songId) === s.overall && <span className="bg-on-pitch/15 text-on-pitch rounded-full px-2 py-0.5 text-[10px] font-medium">best</span>}
                <ChevronRight className="text-muted-foreground size-4" />
              </button>
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Delete take of ${s.songTitle} from ${when(s.startedAt)}`}
                title="Delete this take"
                className="opacity-60 group-hover:opacity-100 focus-visible:opacity-100"
                onClick={() => setToDelete(s)}
              >
                <Trash2 />
              </Button>
            </li>
          ))}
        </ul>
      </div>

      <ConfirmDialog
        open={!!toDelete}
        title="Delete this take?"
        confirmLabel="Delete"
        destructive
        onCancel={() => setToDelete(null)}
        onConfirm={() => {
          const s = toDelete
          setToDelete(null)
          if (s) void window.muzi.sessions.remove(s.id).then(refresh)
        }}
      >
        {toDelete && (
          <>
            {toDelete.songTitle}, {when(toDelete.startedAt)} (score {toDelete.overall}). Its score and recorded pitch line will be removed. This can't be undone.
          </>
        )}
      </ConfirmDialog>
    </div>
  )
}
