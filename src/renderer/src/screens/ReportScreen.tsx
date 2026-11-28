import { useCallback, useEffect, useState } from 'react'
import { motion } from 'motion/react'
import { ReplayPlayer } from '@/audio/replay'
import { recordingNotes } from '@/audio/studio/finishTake'
import { ReplayPanel } from '@/components/report/ReplayPanel'
import { ArrowLeft, Headphones, Info, Lightbulb, Mic, Repeat, Sparkles, ThumbsUp, Trash2, Trophy } from 'lucide-react'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { mediaUrl, type PitchData, type SessionDetail, type SessionSummary, type SessionTake } from '@shared/ipc'
import { buildFeedback } from '@shared/feedback'
import { WEIGHTS } from '@shared/scoring'
import { Button } from '@/components/ui/button'
import { ScoreDial } from '@/components/report/ScoreDial'
import { SessionGraph } from '@/components/report/SessionGraph'
import { formatTime } from '@/lib/format'
import { midiToName } from '@/lib/notes'
import { cn } from '@/lib/utils'
import { navigation, reportSelection, studioLoopRequest, studioSelection } from '@/state/navigation'

interface Loaded {
  detail: SessionDetail
  take: SessionTake | null
  pitch: PitchData | null
  history: SessionSummary[]
}

function Metric({ label, value, sub, hint }: { label: string; value: string; sub?: string; hint: string }): React.JSX.Element {
  return (
    <div className="bg-card/60 rounded-xl border p-3 backdrop-blur-md" title={hint}>
      <div className="text-muted-foreground text-[10px] uppercase tracking-[0.14em]">{label}</div>
      <div className="mt-1 font-mono text-xl font-semibold tabular-nums">{value}</div>
      {sub && <div className="text-muted-foreground mt-0.5 text-[11px]">{sub}</div>}
    </div>
  )
}

const ICON = { praise: ThumbsUp, tip: Lightbulb, info: Info } as const

/** Shown instead of "Listen back" when a take has no recording, always saying why. */
function NoRecording({ note }: { note: string | undefined }): React.JSX.Element {
  const text =
    note === 'empty'
      ? 'Recording was on, but no singing was captured during playback, so there is nothing to play back. Check the mic is on and sing while the song plays.'
      : note?.startsWith('failed')
        ? `The recording could not be saved (${note.slice(8)}). The score above is safe.`
        : 'This take wasn’t recorded. To hear yourself next time, switch on “Record voice” (bottom right in the Studio, next to Mic) before you sing.'
  return (
    <section className="bg-card/40 flex items-start gap-2 rounded-xl border border-dashed p-4 text-sm" data-testid="no-recording">
      <Headphones className="text-muted-foreground mt-0.5 size-4 shrink-0" />
      <div>
        <h2 className="font-semibold">Listen back</h2>
        <p className="text-muted-foreground mt-0.5 text-xs leading-relaxed">{text}</p>
      </div>
    </section>
  )
}

export function ReportScreen(): React.JSX.Element {
  const [data, setData] = useState<Loaded | null>(null)
  const [missing, setMissing] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [player] = useState(() => new ReplayPlayer())
  useEffect(() => () => player.dispose(), [player])
  useEffect(() => {
    const d = data?.detail
    if (d?.recording) void player.load(d.songId, d.id, d.recording, d.settings)
  }, [data, player])
  const getPlayhead = useCallback(() => player.getSongPosition(), [player])

  useEffect(() => {
    const id = reportSelection.get()
    if (!id) return setMissing(true)
    void (async () => {
      const detail = await window.muzi.sessions.get(id)
      if (!detail) return setMissing(true)
      const [take, pitch, history] = await Promise.all([
        window.muzi.sessions.take(id),
        fetch(mediaUrl(detail.songId, 'pitch')).then((r) => (r.ok ? (r.json() as Promise<PitchData>) : null)).catch(() => null),
        window.muzi.sessions.list(detail.songId),
      ])
      setData({ detail, take, pitch, history })
    })()
  }, [])

  if (missing) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3">
        <p className="text-muted-foreground text-sm">This report is no longer available.</p>
        <Button onClick={() => navigation.go('progress')}>Go to Progress</Button>
      </div>
    )
  }
  if (!data) return <div className="text-muted-foreground flex h-full items-center justify-center text-sm">Loading report…</div>

  const { detail: d, take, pitch, history } = data
  const r = d.result
  const fb = buildFeedback(r, midiToName, d.settings.toleranceCents)
  const earlier = history.filter((s) => s.startedAt < d.startedAt)
  const prevBest = earlier.length ? Math.max(...earlier.map((s) => s.overall)) : null
  const previous = earlier[0] ?? null
  const isBest = prevBest !== null && d.overall > prevBest
  const pct = (v: number): string => `${Math.round(v * 100)}%`

  const practise = (p: { start: number; end: number }): void => {
    studioSelection.set(d.songId)
    studioLoopRequest.set({ songId: d.songId, start: Math.max(0, p.start - 1), end: p.end + 0.5 })
    navigation.go('studio')
  }

  return (
    <div className="h-full overflow-y-auto px-8 pt-4 pb-32">
      <div className="mx-auto max-w-5xl space-y-5">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="sm" onClick={() => navigation.go('progress')}>
            <ArrowLeft /> Progress
          </Button>
          <div className="text-muted-foreground text-xs">
            {new Date(d.startedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })} · {Math.round(d.scoredSec)} s scored
          </div>
        </div>

        {/* Headline */}
        <div className="flex flex-wrap items-center gap-8">
          <ScoreDial score={d.overall} />
          <div className="min-w-0 flex-1 space-y-2">
            <p className="text-muted-foreground text-[11px] uppercase tracking-[0.16em]">{d.songTitle}</p>
            <h1 className="text-3xl font-semibold tracking-tight">{fb.grade}</h1>
            <p className="text-muted-foreground text-sm">{fb.headline}</p>
            <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
              {isBest && (
                <motion.span initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ delay: 1.2 }} className="bg-on-pitch/15 text-on-pitch flex items-center gap-1 rounded-full px-2.5 py-1 font-medium">
                  <Trophy className="size-3.5" /> New personal best
                </motion.span>
              )}
              {previous && (
                <span className="bg-muted rounded-full px-2.5 py-1">
                  Last time {previous.overall}{' '}
                  <span className={cn('font-medium', d.overall >= previous.overall ? 'text-on-pitch' : 'text-sharp')}>
                    ({d.overall >= previous.overall ? '+' : ''}
                    {d.overall - previous.overall})
                  </span>
                </span>
              )}
              {prevBest !== null && !isBest && <span className="bg-muted rounded-full px-2.5 py-1">Personal best {prevBest}</span>}
              {!earlier.length && <span className="bg-muted rounded-full px-2.5 py-1">First scored take of this song</span>}
              {((d.settings.speedPct ?? 100) !== 100 || (d.settings.semitones ?? 0) !== 0) && (
                <span className="bg-accent/15 text-accent rounded-full px-2.5 py-1" data-testid="report-practice-settings">
                  Practised at {d.settings.speedPct ?? 100}% speed
                  {d.settings.semitones ? `, key ${d.settings.semitones > 0 ? '+' : '−'}${Math.abs(d.settings.semitones)}` : ''}
                </span>
              )}
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <Button
              variant="primary"
              size="lg"
              onClick={() => {
                studioSelection.set(d.songId)
                navigation.go('studio')
              }}
            >
              <Mic /> Try again
            </Button>
            <Button onClick={() => navigation.go('library')}>Library</Button>
            <Button variant="ghost" onClick={() => setConfirmDelete(true)}>
              <Trash2 /> Delete take
            </Button>
          </div>
        </div>

        {/* Breakdown */}
        <div className="grid grid-cols-5 gap-3">
          <Metric label="Pitch" value={pct(r.pitch)} sub={`${Math.round(WEIGHTS.pitch * 100)}% of score`} hint={`Average pitch credit: full within ±${d.settings.toleranceCents} cents, fading to none at ±${d.settings.zeroCreditCents}.`} />
          <Metric label="Timing" value={pct(r.timing)} sub={`${Math.round(WEIGHTS.timing * 100)}% · typical ${Math.round(Math.abs(r.medianLagMs))} ms ${r.medianLagMs >= 0 ? 'late' : 'early'}`} hint="Full marks within 80 ms of the singer, none beyond 400 ms." />
          <Metric label="Coverage" value={pct(r.coverage)} sub={`${Math.round(WEIGHTS.coverage * 100)}% of score`} hint="How much of the singer's melody you sang (in the part you attempted)." />
          <Metric label="Avg deviation" value={`${Math.round(r.meanAbsCents)} ¢`} sub={Math.abs(r.medianSignedCents) < 10 ? 'no sharp/flat tendency' : `tends ${r.medianSignedCents < 0 ? 'flat' : 'sharp'} (${Math.round(r.medianSignedCents)} ¢)`} hint="Average distance from the singer's pitch. 100 cents = one semitone." />
          <Metric label={`Within ±${d.settings.toleranceCents} ¢`} value={pct(r.withinTolerance)} sub="of your singing" hint="Share of your sung frames inside the green zone." />
        </div>

        {d.recording ? <ReplayPanel player={player} detail={d} /> : <NoRecording note={recordingNotes.get(d.id)} />}

        {/* Graph */}
        <section className="bg-card/60 rounded-xl border p-4 backdrop-blur-md">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-sm font-semibold">Your take against the original</h2>
            <div className="text-muted-foreground flex items-center gap-3 text-[11px]">
              <span className="flex items-center gap-1"><span className="bg-ref-line inline-block h-0.5 w-4" /> singer</span>
              <span className="flex items-center gap-1"><span className="bg-on-pitch inline-block h-0.5 w-4" /> you, on pitch</span>
              <span className="flex items-center gap-1"><span className="bg-user-line inline-block h-0.5 w-4" /> close</span>
              <span className="flex items-center gap-1"><span className="bg-sharp inline-block h-0.5 w-4" /> off</span>
            </div>
          </div>
          {pitch && take ? (
            <SessionGraph
              pitch={pitch}
              take={take}
              phrases={r.phrases}
              octaveFree={d.settings.octaveFree}
              tolerance={d.settings.toleranceCents}
              zeroCredit={d.settings.zeroCreditCents}
              semitones={d.settings.semitones ?? 0}
              onSeek={d.recording ? (t) => void player.play(t) : undefined}
              getPlayhead={d.recording ? getPlayhead : undefined}
            />
          ) : (
            <p className="text-muted-foreground py-10 text-center text-xs">The detailed graph isn't available (the song's analysis or this take's data is missing).</p>
          )}
          <p className="text-muted-foreground mt-1 text-[11px]">Bars underneath: one per phrase, coloured by its score. Hover for details.</p>
        </section>

        <div className="grid grid-cols-[1.4fr_1fr] gap-4">
          <section className="bg-card/60 rounded-xl border p-4 backdrop-blur-md">
            <h2 className="mb-3 flex items-center gap-1.5 text-sm font-semibold">
              <Sparkles className="text-primary size-4" /> Feedback
            </h2>
            <ul className="space-y-2.5" data-testid="report-feedback">
              {fb.items.map((it, i) => {
                const Icon = ICON[it.kind]
                return (
                  <li key={i} className="flex gap-2 text-sm leading-snug">
                    <Icon className={cn('mt-0.5 size-4 shrink-0', it.kind === 'praise' ? 'text-on-pitch' : it.kind === 'tip' ? 'text-user-line' : 'text-muted-foreground')} />
                    <span>{it.text}</span>
                  </li>
                )
              })}
            </ul>
          </section>
          <section className="bg-card/60 rounded-xl border p-4 backdrop-blur-md">
            <h2 className="mb-3 flex items-center gap-1.5 text-sm font-semibold">
              <Repeat className="text-primary size-4" /> Practise these sections
            </h2>
            {fb.practise.length ? (
              <ul className="space-y-2">
                {fb.practise.map((p) => (
                  <li key={p.start} className="bg-muted/50 flex items-center gap-3 rounded-lg px-3 py-2">
                    <span className="font-mono text-xs">
                      {formatTime(p.start)}–{formatTime(p.end)}
                    </span>
                    <span className={cn('text-xs font-semibold', p.score < 50 ? 'text-sharp' : 'text-user-line')}>{p.score}</span>
                    <Button size="sm" className="ml-auto" onClick={() => practise(p)}>
                      Loop it
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground text-sm">No weak sections in this take. Try the whole song, or sing without the original vocal.</p>
            )}
          </section>
        </div>

        <p className="text-muted-foreground text-[11px] leading-relaxed">
          Melody Match = {WEIGHTS.pitch * 100}% pitch + {WEIGHTS.timing * 100}% timing + {WEIGHTS.coverage * 100}% coverage, measured only where you sang along and the
          original's pitch is reliable. It shows how closely you followed this recording's melody, not how good your voice is. Your tone and timbre are never judged.
        </p>
      </div>
      <ConfirmDialog
        open={confirmDelete}
        title="Delete this take?"
        confirmLabel="Delete"
        destructive
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => {
          setConfirmDelete(false)
          void window.muzi.sessions.remove(d.id).then(() => navigation.go('progress'))
        }}
      >
        Its score and recorded pitch line will be removed. This can't be undone.
      </ConfirmDialog>
    </div>
  )
}
