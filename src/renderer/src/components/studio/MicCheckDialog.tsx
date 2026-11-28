import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { CheckCircle2, AlertTriangle, Mic } from 'lucide-react'
import { studio } from '@/audio/studio/StudioEngine'
import { analyseMicCheck, type MicCheckFrame, type MicCheckResult } from '@/audio/studio/micCheck'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

const SECONDS = 5

/** Records a few seconds of a steady "aaa" and explains how well Muzi hears it. */
export function MicCheckDialog({ open, onClose }: { open: boolean; onClose: () => void }): React.JSX.Element {
  const [phase, setPhase] = useState<'intro' | 'recording' | 'done'>('intro')
  const [result, setResult] = useState<MicCheckResult | null>(null)
  const [elapsed, setElapsed] = useState(0)
  const levelRef = useRef<HTMLDivElement>(null)
  const stopRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    if (open) {
      setPhase('intro')
      setResult(null)
    } else stopRef.current?.()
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

  const start = (): void => {
    if (studio.getSnapshot().mic !== 'on') {
      setResult({ verdict: 'silent', levelDb: 0, pitchedShare: 0, wobbleCents: 0, noiseDb: 0, advice: ['Turn the microphone on first (the Mic button at the bottom right).'] })
      setPhase('done')
      return
    }
    studio.pause()
    const frames: MicCheckFrame[] = []
    const off = studio.onFrames((fs) => {
      for (const f of fs) frames.push({ rms: f.rms, f0: f.f0, clarity: f.clarity })
      const last = fs[fs.length - 1]
      if (last && levelRef.current) levelRef.current.style.width = `${Math.max(0, Math.min(100, ((20 * Math.log10(Math.max(last.rms, 1e-5)) + 60) / 60) * 100))}%`
    })
    const t0 = performance.now()
    const tick = setInterval(() => setElapsed((performance.now() - t0) / 1000), 100)
    const done = setTimeout(() => {
      finish()
      setResult(analyseMicCheck(frames))
      setPhase('done')
    }, SECONDS * 1000)
    const finish = (): void => {
      off()
      clearInterval(tick)
      clearTimeout(done)
      stopRef.current = null
    }
    stopRef.current = finish
    setElapsed(0)
    setPhase('recording')
  }

  const good = result?.verdict === 'good'

  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-sm" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <motion.div role="dialog" aria-modal="true" aria-labelledby="mic-title" className="bg-popover w-[480px] rounded-2xl border p-6 shadow-2xl" initial={{ scale: 0.96, y: 8 }} animate={{ scale: 1, y: 0 }}>
            <div className="flex items-center gap-2">
              <Mic className="text-primary size-4" />
              <h2 id="mic-title" className="text-sm font-semibold">Microphone check</h2>
            </div>

            {phase === 'intro' && (
              <p className="text-muted-foreground mt-3 text-sm leading-relaxed">
                Sit where you normally sing. Press <b className="text-foreground">Start</b> and sing one comfortable, steady note on an open
                <b className="text-foreground"> “aaa”</b> for {SECONDS} seconds, at your normal singing volume.
              </p>
            )}

            {phase === 'recording' && (
              <div className="mt-4 space-y-2">
                <p className="text-sm font-medium">Sing “aaa”… {Math.max(0, Math.ceil(SECONDS - elapsed))}</p>
                <div className="bg-muted h-2 overflow-hidden rounded-full">
                  <div ref={levelRef} className="h-full rounded-full bg-[linear-gradient(90deg,var(--on-pitch),var(--user-line),var(--sharp))] transition-[width] duration-75" style={{ width: 0 }} />
                </div>
                <p className="text-muted-foreground text-[11px]">Input level</p>
              </div>
            )}

            {phase === 'done' && result && (
              <div className="mt-4 space-y-3" data-testid="mic-check-result">
                <div className={cn('flex items-center gap-2 text-sm font-semibold', good ? 'text-on-pitch' : 'text-user-line')}>
                  {good ? <CheckCircle2 className="size-4" /> : <AlertTriangle className="size-4" />}
                  {good ? 'Your microphone is fine' : result.verdict === 'silent' ? 'Muzi could not hear you' : 'Your microphone setup needs a tweak'}
                </div>
                {result.verdict !== 'silent' && (
                  <div className="grid grid-cols-3 gap-2 text-center">
                    {[
                      ['Level', `${result.levelDb} dB`, 'good: −35 to −6'],
                      ['Clear pitch', `${Math.round(result.pitchedShare * 100)}%`, 'good: over 60%'],
                      ['Background', `${result.noiseDb} dB`, 'quieter is better'],
                    ].map(([k, v, h]) => (
                      <div key={k} className="bg-muted/60 rounded-lg p-2">
                        <div className="text-muted-foreground text-[10px] uppercase tracking-[0.12em]">{k}</div>
                        <div className="font-mono text-sm font-semibold">{v}</div>
                        <div className="text-muted-foreground text-[10px]">{h}</div>
                      </div>
                    ))}
                  </div>
                )}
                <ul className="list-disc space-y-1 pl-4 text-xs leading-relaxed">
                  {result.advice.map((a) => (
                    <li key={a}>{a}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="mt-6 flex justify-end gap-2">
              <Button onClick={onClose}>Close</Button>
              {phase !== 'recording' && (
                <Button variant="primary" onClick={start}>
                  {phase === 'intro' ? 'Start' : 'Check again'}
                </Button>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
