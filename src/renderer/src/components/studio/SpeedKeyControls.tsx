import { Gauge, Minus, Music2, Plus, X } from 'lucide-react'
import { KEY_MAX, KEY_MIN, SPEED_STEPS } from '@shared/ipc'
import { Button } from '@/components/ui/button'

export interface Preparing {
  speedPct: number
  semitones: number
  fraction: number
  /** Still settling clicks; rendering hasn't started */
  waiting?: boolean
}

const keyLabel = (k: number): string => (k === 0 ? 'Original' : `${k > 0 ? '+' : '−'}${Math.abs(k)}`)

/**
 * Practice speed (70–100 %) and key (−6…+6 semitones). A new combination is
 * rendered once by the engine (~30–40 s for a full song) while you keep
 * practising at the current setting; it switches over when ready.
 */
export function SpeedKeyControls({
  speedPct,
  semitones,
  preparing,
  disabled,
  onChange,
  onCancel,
}: {
  speedPct: number
  semitones: number
  preparing: Preparing | null
  disabled: boolean
  onChange: (speedPct: number, semitones: number) => void
  onCancel: () => void
}): React.JSX.Element {
  const shownSpeed = preparing?.speedPct ?? speedPct
  const shownKey = preparing?.semitones ?? semitones
  return (
    <div className="flex flex-col gap-1" data-testid="speed-key" data-busy={preparing ? 'yes' : 'no'}>
      <div className="flex items-center gap-3 text-[11px]">
        <label className="flex items-center gap-1.5">
          <Gauge className="text-muted-foreground size-3.5" aria-hidden />
          <span className="text-muted-foreground">Speed</span>
          <select
            aria-label="Practice speed"
            className="bg-background/60 h-7 rounded-md border px-1.5 font-mono text-xs outline-none"
            value={shownSpeed}
            disabled={disabled}
            onChange={(e) => onChange(Number(e.target.value), shownKey)}
          >
            {SPEED_STEPS.map((s) => (
              <option key={s} value={s}>
                {s}%
              </option>
            ))}
          </select>
        </label>
        <div className="flex items-center gap-1" role="group" aria-label="Key">
          <Music2 className="text-muted-foreground size-3.5" aria-hidden />
          <span className="text-muted-foreground">Key</span>
          <Button variant="ghost" size="sm" className="h-7 px-1.5" aria-label="Key down a semitone" disabled={disabled || shownKey <= KEY_MIN} onClick={() => onChange(shownSpeed, shownKey - 1)}>
            <Minus />
          </Button>
          <span className="w-14 text-center font-mono text-xs" data-testid="key-value">
            {keyLabel(shownKey)}
          </span>
          <Button variant="ghost" size="sm" className="h-7 px-1.5" aria-label="Key up a semitone" disabled={disabled || shownKey >= KEY_MAX} onClick={() => onChange(shownSpeed, shownKey + 1)}>
            <Plus />
          </Button>
        </div>
      </div>
      {preparing && !preparing.waiting && (
        <div className="flex items-center gap-2 text-[10px]" role="status" data-testid="variant-progress">
          <div className="bg-muted h-1 w-28 overflow-hidden rounded-full">
            <div className="h-full bg-[linear-gradient(90deg,var(--primary),var(--accent))] transition-[width]" style={{ width: `${Math.round(preparing.fraction * 100)}%` }} />
          </div>
          <span className="text-muted-foreground">
            Preparing {preparing.speedPct}% · key {keyLabel(preparing.semitones)} ({Math.round(preparing.fraction * 100)}%). Keep practising meanwhile.
          </span>
          <button type="button" onClick={onCancel} aria-label="Cancel preparing" className="text-muted-foreground hover:text-foreground">
            <X className="size-3" />
          </button>
        </div>
      )}
    </div>
  )
}
