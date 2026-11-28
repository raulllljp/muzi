import { useEffect, useRef } from 'react'
import { PITCH_TOLERANCE_CENTS } from '@shared/ipc'
import { studio } from '@/audio/studio/StudioEngine'
import { midiToName, midiToSargam } from '@/lib/notes'

const METER_RANGE = 100 // cents shown either side of the target

const GUIDANCE_TEXT = {
  on: ['✓', 'On pitch'],
  higher: ['↑', 'Sing higher'],
  lower: ['↓', 'Sing lower'],
  none: ['', ''],
} as const

/**
 * Target note, your note, a cents meter and plain-language guidance.
 * Updated from animation frames by writing to the DOM directly.
 */
export function LiveReadout({ notation, tonicPc }: { notation: 'western' | 'sargam'; tonicPc: number }): React.JSX.Element {
  const els = {
    target: useRef<HTMLDivElement>(null),
    you: useRef<HTMLDivElement>(null),
    cents: useRef<HTMLDivElement>(null),
    needle: useRef<HTMLDivElement>(null),
    guideIcon: useRef<HTMLSpanElement>(null),
    guideText: useRef<HTMLSpanElement>(null),
    guide: useRef<HTMLDivElement>(null),
    level: useRef<HTMLDivElement>(null),
    octave: useRef<HTMLDivElement>(null),
  }
  const opts = useRef({ notation, tonicPc })
  opts.current = { notation, tonicPc }

  useEffect(() => {
    let raf = 0
    const name = (m: number): string => {
      if (!Number.isFinite(m)) return '–'
      const { notation: n, tonicPc: pc } = opts.current
      return n === 'sargam' ? `${midiToSargam(m, pc)} · ${midiToName(m)}` : midiToName(m)
    }
    const set = (r: React.RefObject<HTMLElement | null>, text: string): void => {
      if (r.current && r.current.textContent !== text) r.current.textContent = text
    }
    const tick = (): void => {
      raf = requestAnimationFrame(tick)
      const l = studio.live
      const fresh = performance.now() - l.lastVoiceAt < 200
      const playing = studio.getSnapshot().status === 'playing'
      set(els.target, playing ? name(l.refMidi) : '–')
      set(els.you, fresh ? name(l.userMidi) : '–')
      const cents = fresh && playing ? l.cents : NaN
      set(els.cents, Number.isFinite(cents) ? `${cents > 0 ? '+' : ''}${Math.round(cents)} ¢` : '')
      if (els.needle.current) {
        const pos = Number.isFinite(cents) ? Math.max(-1, Math.min(1, cents / METER_RANGE)) : 0
        els.needle.current.style.transform = `translateX(${pos * 100}%)`
        els.needle.current.style.opacity = Number.isFinite(cents) ? '1' : '0'
      }
      const gd = fresh && playing ? l.guidance : 'none'
      set(els.guideIcon, GUIDANCE_TEXT[gd][0])
      set(els.guideText, GUIDANCE_TEXT[gd][1] || (playing ? (Number.isFinite(l.refMidi) ? 'Sing along…' : 'No singing here') : 'Press play to start'))
      if (els.guide.current) els.guide.current.dataset.state = gd
      if (els.level.current) {
        const db = 20 * Math.log10(Math.max(l.level, 1e-5))
        els.level.current.style.width = `${Math.max(0, Math.min(100, ((db + 60) / 60) * 100))}%`
      }
      set(els.octave, fresh && playing && l.octaves !== 0 ? `You're singing ${Math.abs(l.octaves)} octave${Math.abs(l.octaves) > 1 ? 's' : ''} ${l.octaves < 0 ? 'below' : 'above'}. That's fine.` : '')
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [])

  const tolPct = (PITCH_TOLERANCE_CENTS / METER_RANGE) * 50

  return (
    <div className="flex h-full flex-col gap-4" aria-live="off">
      <div className="grid grid-cols-2 gap-2">
        <div className="bg-muted/50 rounded-xl p-3">
          <div className="text-muted-foreground text-[10px] uppercase tracking-[0.14em]">Target</div>
          <div ref={els.target} className="text-ref-line mt-1 font-mono text-xl font-semibold tabular-nums">–</div>
        </div>
        <div className="bg-muted/50 rounded-xl p-3">
          <div className="text-muted-foreground text-[10px] uppercase tracking-[0.14em]">You</div>
          <div ref={els.you} data-testid="readout-you" className="text-user-line mt-1 font-mono text-xl font-semibold tabular-nums">–</div>
        </div>
      </div>

      {/* Cents meter: centre = exactly on the target; shaded zone = ±tolerance */}
      <div>
        <div className="text-muted-foreground mb-1.5 flex justify-between font-mono text-[10px]">
          <span>flat −{METER_RANGE}</span>
          <span ref={els.cents} className="text-foreground text-xs font-semibold" />
          <span>+{METER_RANGE} sharp</span>
        </div>
        <div className="bg-muted relative h-3 overflow-hidden rounded-full">
          <div className="bg-on-pitch/25 absolute inset-y-0" style={{ left: `${50 - tolPct}%`, width: `${tolPct * 2}%` }} />
          <div className="bg-foreground/40 absolute inset-y-0 left-1/2 w-px" />
          <div className="absolute inset-y-0 left-1/2 w-full transition-transform duration-75" ref={els.needle} style={{ opacity: 0 }}>
            <div className="bg-foreground absolute inset-y-[-2px] -ml-[3px] w-1.5 rounded-full shadow" />
          </div>
        </div>
        <p className="text-muted-foreground mt-1 text-[10px]">Green zone: within ±{PITCH_TOLERANCE_CENTS} cents</p>
      </div>

      <div
        ref={els.guide}
        data-state="none"
        className="flex items-center gap-2 rounded-xl border px-3 py-3 text-sm font-semibold transition-colors data-[state=higher]:border-flat/50 data-[state=higher]:text-flat data-[state=lower]:border-sharp/50 data-[state=lower]:text-sharp data-[state=on]:border-on-pitch/50 data-[state=on]:text-on-pitch"
      >
        <span ref={els.guideIcon} className="w-4 text-center text-lg leading-none" />
        <span ref={els.guideText} data-testid="readout-guidance">Press play to start</span>
      </div>
      <div ref={els.octave} className="text-muted-foreground -mt-2 min-h-4 text-[11px]" />

      <div className="mt-auto">
        <div className="text-muted-foreground mb-1 text-[10px] uppercase tracking-[0.14em]">Mic level</div>
        <div className="bg-muted h-1.5 overflow-hidden rounded-full">
          <div ref={els.level} className="h-full rounded-full bg-[linear-gradient(90deg,var(--on-pitch),var(--user-line),var(--sharp))]" style={{ width: 0 }} />
        </div>
      </div>
    </div>
  )
}
