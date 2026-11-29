import { useState } from 'react'
import { motion } from 'motion/react'
import { AlertTriangle, Cpu, Download, HardDrive, ShieldCheck, Sparkles, X, Zap } from 'lucide-react'
import type { SetupStatus } from '@shared/ipc'
import { Button } from '@/components/ui/button'
import { ProgressiveFluxLoader } from '@/components/ui/progressive-flux-loader'
import { formatBytes } from '@/lib/format'
import { cn } from '@/lib/utils'

const PHASES = [
  { at: 0, label: 'Getting Python ready' },
  { at: 55, label: 'Downloading AI models' },
  { at: 95, label: 'Checking everything' },
  { at: 100, label: 'All set' },
]

/**
 * Shown on the first launch of an installed Muzi: downloads exactly what this
 * PC needs (GPU or CPU build of the engine, the AI models), once. Afterwards
 * Muzi works fully offline.
 */
export function SetupScreen({ status }: { status: SetupStatus }): React.JSX.Element {
  const gpu = status.hardware?.flavor === 'cu130'
  const [includeQuality, setIncludeQuality] = useState(gpu)
  const running = status.state === 'running'
  const required = status.models.filter((m) => !m.optional)
  const quality = status.models.find((m) => m.optional)
  const total = status.runtimeBytes + required.reduce((n, m) => n + m.bytes, 0) + (includeQuality && quality ? quality.bytes : 0)

  return (
    <div className="flex h-full items-center justify-center overflow-y-auto px-8 py-10">
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        className="bg-card/75 w-full max-w-xl rounded-2xl border p-8 backdrop-blur-xl"
        data-testid="setup-screen"
      >
        <div className="flex items-center gap-3">
          <span className="bg-primary/12 ring-primary/30 flex size-11 items-center justify-center rounded-xl ring-1">
            <Sparkles className="text-primary size-5" strokeWidth={1.7} />
          </span>
          <div>
            <h1 className="text-xl font-semibold tracking-tight">Welcome to Muzi</h1>
            <p className="text-muted-foreground text-sm">One-time setup, then Muzi works without the internet.</p>
          </div>
        </div>

        {running ? (
          <div className="mt-8 space-y-3">
            <ProgressiveFluxLoader
              value={Math.round(status.fraction * 100)}
              phases={PHASES}
              className="max-w-none gap-4"
              textClassName="text-xl sm:text-xl text-foreground/80"
              barClassName="h-3"
              ariaLabel="Setup progress"
            />
            <div className="text-muted-foreground flex justify-between gap-4 text-[11px]" role="status" aria-live="polite">
              <span className="truncate">{status.detail ?? 'Starting…'}</span>
              <span className="font-mono">{Math.round(status.fraction * 100)}%</span>
            </div>
            <p className="text-muted-foreground text-[11px]">
              You can cancel at any time; finished downloads are kept and setup continues where it stopped.
            </p>
            <div className="flex justify-end">
              <Button onClick={() => void window.muzi.setup.cancel()}>
                <X /> Cancel
              </Button>
            </div>
          </div>
        ) : (
          <>
            <div className="bg-muted/50 mt-6 flex items-start gap-3 rounded-xl p-4 text-sm">
              {gpu ? <Zap className="text-accent mt-0.5 size-4 shrink-0" /> : <Cpu className="text-accent mt-0.5 size-4 shrink-0" />}
              <p>{status.hardware?.reason ?? 'Checking your computer…'}</p>
            </div>

            <ul className="mt-4 space-y-2 text-sm">
              <li className="flex justify-between gap-4">
                <span>Audio engine ({gpu ? 'GPU build' : 'CPU build'}) and Python</span>
                <span className="text-muted-foreground font-mono text-xs">~{formatBytes(status.runtimeBytes)}</span>
              </li>
              {required.map((m) => (
                <li key={m.id} className="flex justify-between gap-4">
                  <span>{m.label}</span>
                  <span className="text-muted-foreground font-mono text-xs">{formatBytes(m.bytes)}</span>
                </li>
              ))}
              {quality && (
                <li>
                  <label className="flex cursor-pointer items-start justify-between gap-4">
                    <span className="flex items-start gap-2">
                      <input
                        type="checkbox"
                        className="accent-primary mt-1"
                        checked={includeQuality}
                        onChange={(e) => setIncludeQuality(e.target.checked)}
                      />
                      <span>
                        {quality.label}
                        <span className="text-muted-foreground block text-xs">
                          {gpu
                            ? 'Cleanest vocals. Recommended for your graphics card.'
                            : 'Cleanest vocals, but slow without an NVIDIA GPU (many minutes per song). You can add it later in Settings.'}
                        </span>
                      </span>
                    </span>
                    <span className="text-muted-foreground font-mono text-xs">{formatBytes(quality.bytes)}</span>
                  </label>
                </li>
              )}
            </ul>

            <div className="text-muted-foreground mt-5 grid grid-cols-2 gap-3 text-[11px]">
              <p className="flex items-start gap-1.5">
                <Download className="mt-px size-3.5 shrink-0" /> About {formatBytes(total)} to download, once.
              </p>
              <p className="flex items-start gap-1.5">
                <ShieldCheck className="mt-px size-3.5 shrink-0" /> Every file is checked against a known fingerprint.
              </p>
              <p className="col-span-2 flex items-start gap-1.5">
                <HardDrive className="mt-px size-3.5 shrink-0" /> Saved in <span className="font-mono break-all">{status.dataDir}</span>
              </p>
            </div>

            {status.error && (
              <p className="text-destructive mt-4 flex items-start gap-1.5 text-xs" role="alert">
                <AlertTriangle className="mt-px size-3.5 shrink-0" /> {status.error}
              </p>
            )}
            {!status.error && status.state === 'idle' && status.detail && (
              <p className="text-muted-foreground mt-4 text-xs">{status.detail}</p>
            )}

            <div className={cn('mt-6 flex justify-end')}>
              <Button variant="primary" size="lg" disabled={!status.hardware} onClick={() => void window.muzi.setup.start({ includeQuality })}>
                <Download /> {status.state === 'failed' ? 'Try again' : 'Set up Muzi'}
              </Button>
            </div>
          </>
        )}
      </motion.div>
    </div>
  )
}
