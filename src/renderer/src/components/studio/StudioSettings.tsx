import { useEffect, useState } from 'react'
import { Mic, Timer } from 'lucide-react'
import { Button } from '@/components/ui/button'

interface Device {
  deviceId: string
  label: string
}

async function listDevices(): Promise<{ inputs: Device[]; outputs: Device[] }> {
  const all = await navigator.mediaDevices.enumerateDevices()
  const pick = (kind: MediaDeviceKind): Device[] =>
    all.filter((d) => d.kind === kind && d.deviceId !== 'communications').map((d) => ({ deviceId: d.deviceId === 'default' ? '' : d.deviceId, label: d.label || 'Unnamed device' }))
  return { inputs: pick('audioinput'), outputs: pick('audiooutput') }
}

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="space-y-1">
      <div className="text-xs font-medium">{label}</div>
      {children}
      {hint && <p className="text-muted-foreground text-[10px] leading-snug">{hint}</p>}
    </div>
  )
}

const selectCls = 'bg-background/60 h-8 w-full rounded-lg border px-2 text-xs outline-none focus-visible:ring-1 focus-visible:ring-ring'

export interface StudioPrefs {
  inputDeviceId: string
  outputDeviceId: string
  latencyMs: number
  latencyOutputLabel: string
  octaveFree: boolean
  notation: 'western' | 'sargam'
}

export function StudioSettings({
  prefs,
  onChange,
  onCalibrate,
  onMicCheck,
  micOn,
}: {
  prefs: StudioPrefs
  onChange: (p: Partial<StudioPrefs>) => void
  onCalibrate: () => void
  onMicCheck: () => void
  micOn: boolean
}): React.JSX.Element {
  const [devices, setDevices] = useState<{ inputs: Device[]; outputs: Device[] }>({ inputs: [], outputs: [] })

  useEffect(() => {
    void listDevices().then(setDevices)
    const refresh = (): void => void listDevices().then(setDevices)
    navigator.mediaDevices.addEventListener('devicechange', refresh)
    return () => navigator.mediaDevices.removeEventListener('devicechange', refresh)
  }, [micOn])

  const outputLabel = devices.outputs.find((d) => d.deviceId === prefs.outputDeviceId)?.label ?? ''
  const staleCalibration = prefs.latencyMs >= 0 && prefs.latencyOutputLabel && outputLabel && prefs.latencyOutputLabel !== outputLabel

  return (
    <div className="space-y-4">
      <Row label="Microphone" hint="Use your USB or wired mic. A Bluetooth headset mic lowers audio quality.">
        <select className={selectCls} value={prefs.inputDeviceId} onChange={(e) => onChange({ inputDeviceId: e.target.value })}>
          {devices.inputs.map((d) => (
            <option key={d.deviceId || 'default'} value={d.deviceId}>
              {d.label}
            </option>
          ))}
        </select>
        <Button size="sm" className="mt-1.5 w-full" onClick={onMicCheck}>
          <Mic /> Check microphone
        </Button>
      </Row>
      <Row label="Headphones / output">
        <select className={selectCls} value={prefs.outputDeviceId} onChange={(e) => onChange({ outputDeviceId: e.target.value })}>
          {devices.outputs.map((d) => (
            <option key={d.deviceId || 'default'} value={d.deviceId}>
              {d.label}
            </option>
          ))}
        </select>
      </Row>

      <Row
        label="Timing delay"
        hint={staleCalibration ? `Measured on “${prefs.latencyOutputLabel}”. Recalibrate for this output.` : 'Lines your voice up with the song. Recalibrate when you change headphones.'}
      >
        <div className="flex items-center gap-2">
          <span className="font-mono text-xs">{prefs.latencyMs >= 0 ? `${prefs.latencyMs} ms` : 'Not calibrated'}</span>
          {prefs.latencyMs >= 0 && (
            <>
              <Button size="sm" variant="ghost" aria-label="Decrease delay by 10 ms" onClick={() => onChange({ latencyMs: Math.max(0, prefs.latencyMs - 10) })}>
                −10
              </Button>
              <Button size="sm" variant="ghost" aria-label="Increase delay by 10 ms" onClick={() => onChange({ latencyMs: Math.min(1000, prefs.latencyMs + 10) })}>
                +10
              </Button>
            </>
          )}
          <Button size="sm" variant={prefs.latencyMs < 0 || staleCalibration ? 'primary' : 'secondary'} className="ml-auto" onClick={onCalibrate}>
            <Timer /> Calibrate
          </Button>
        </div>
      </Row>

      <Row label="Note names">
        <select className={selectCls} value={prefs.notation} onChange={(e) => onChange({ notation: e.target.value as StudioPrefs['notation'] })}>
          <option value="western">Western (C D E)</option>
          <option value="sargam">Sargam (Sa Re Ga), relative to the song's Sa</option>
        </select>
      </Row>

      <label className="flex items-start gap-2 text-xs">
        <input type="checkbox" className="accent-primary mt-0.5" checked={prefs.octaveFree} onChange={(e) => onChange({ octaveFree: e.target.checked })} />
        <span>
          <span className="font-medium">Any octave counts</span>
          <span className="text-muted-foreground block text-[10px] leading-snug">
            Singing the melody an octave lower or higher than the original singer is treated as correct.
          </span>
        </span>
      </label>
    </div>
  )
}
