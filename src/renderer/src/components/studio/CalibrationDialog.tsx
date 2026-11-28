import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Timer } from 'lucide-react'
import { studio } from '@/audio/studio/StudioEngine'
import { CALIBRATION_CLICKS, runCalibration } from '@/audio/studio/runCalibration'
import type { CalibrationResult } from '@/audio/studio/calibration'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

type Phase = 'intro' | 'running' | 'done'

/**
 * Measures the round-trip delay (headphones + microphone) by having the user
 * say "ta" on 10 clicks. Essential for Bluetooth headphones (~150–300 ms).
 */
export function CalibrationDialog({ open, outputLabel, onClose, onSaved }: { open: boolean; outputLabel: string; onClose: () => void; onSaved: (ms: number) => void }): React.JSX.Element {
  const [phase, setPhase] = useState<Phase>('intro')
  const [heard, setHeard] = useState(-1)
  const [result, setResult] = useState<CalibrationResult | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    if (open) {
      setPhase('intro')
      setResult(null)
      setHeard(-1)
    } else abortRef.current?.abort()
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open, onClose])

  const start = async (): Promise<void> => {
    if (studio.getSnapshot().mic !== 'on') {
      setResult({ ok: false, latency: 0, spread: 0, matched: 0, reason: 'Turn the microphone on first.' })
      setPhase('done')
      return
    }
    studio.pause()
    const ac = new AbortController()
    abortRef.current = ac
    setPhase('running')
    setHeard(-1)
    try {
      const r = await runCalibration(studio, setHeard, ac.signal)
      setResult(r)
      setPhase('done')
    } catch {
      /* cancelled */
    }
  }

  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-sm" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <motion.div role="dialog" aria-modal="true" aria-labelledby="cal-title" className="bg-popover w-[460px] rounded-2xl border p-6 shadow-2xl" initial={{ scale: 0.96, y: 8 }} animate={{ scale: 1, y: 0 }}>
            <div className="flex items-center gap-2">
              <Timer className="text-primary size-4" />
              <h2 id="cal-title" className="text-sm font-semibold">Calibrate timing</h2>
            </div>
            <p className="text-muted-foreground mt-2 text-xs leading-relaxed">
              Headphones, especially Bluetooth ones, delay the sound you hear. Muzi measures that delay so your voice lines up with the song.
              {outputLabel && <span className="text-foreground"> Output: {outputLabel}.</span>}
            </p>

            <div className="my-6 flex justify-center gap-2" aria-hidden>
              {Array.from({ length: CALIBRATION_CLICKS }, (_, i) => (
                <span key={i} className={cn('size-3.5 rounded-full transition-all duration-100', i <= heard ? 'bg-primary scale-110 shadow-[0_0_10px_var(--primary)]' : 'bg-muted')} />
              ))}
            </div>

            {phase === 'intro' && (
              <ol className="text-muted-foreground list-decimal space-y-1 pl-4 text-xs">
                <li>Wear the headphones you'll practise with.</li>
                <li>You'll hear {CALIBRATION_CLICKS} clicks. Say a short, clear <b className="text-foreground">“ta”</b> exactly on each one.</li>
                <li>Stay in time with what you hear. Don't try to compensate.</li>
              </ol>
            )}
            {phase === 'running' && <p className="text-center text-sm font-medium">Say “ta” on every click…</p>}
            {phase === 'done' && result && (
              <div className={cn('rounded-lg border p-3 text-xs', result.ok ? 'border-on-pitch/40' : 'border-destructive/40')} role="status">
                {result.ok ? (
                  <>
                    <p className="text-sm font-semibold">
                      Delay: <span className="font-mono">{Math.round(result.latency * 1000)} ms</span>
                    </p>
                    <p className="text-muted-foreground mt-1">
                      Consistency ±{Math.round(result.spread * 1000)} ms over {result.matched} clicks.{' '}
                      {result.latency > 0.12 ? 'Typical for Bluetooth.' : 'Typical for wired audio.'}
                    </p>
                  </>
                ) : (
                  <p className="text-destructive">{result.reason}</p>
                )}
              </div>
            )}

            <div className="mt-6 flex justify-end gap-2">
              <Button onClick={onClose}>{phase === 'done' && result?.ok ? 'Discard' : 'Cancel'}</Button>
              {phase !== 'running' && (
                <Button variant={result?.ok ? 'secondary' : 'primary'} onClick={() => void start()}>
                  {phase === 'intro' ? 'Start' : 'Try again'}
                </Button>
              )}
              {phase === 'done' && result?.ok && (
                <Button variant="primary" onClick={() => onSaved(Math.round(result.latency * 1000))}>
                  Save
                </Button>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
