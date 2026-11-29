import { useEffect, useRef, useState } from 'react'
import { motion } from 'motion/react'
import { CheckCircle2, CircleDashed, Download, Monitor, Moon, RotateCw, Sun, Play, Square, Trash2, Wrench } from 'lucide-react'
import type { AppInfo, EngineInfo, TaskProgress, ThemeMode } from '@shared/ipc'
import { cn } from '@/lib/utils'
import { formatBytes } from '@/lib/format'
import { useEngineStatus } from '@/hooks/useEngineStatus'
import { useSetupStatus } from '@/hooks/useSetupStatus'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'

function Section({ title, description, children }: { title: string; description: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <section className="bg-card/70 rounded-xl border p-5 backdrop-blur-md">
      <h2 className="text-sm font-semibold">{title}</h2>
      <p className="text-muted-foreground mt-0.5 mb-4 text-xs">{description}</p>
      {children}
    </section>
  )
}

const THEMES: { mode: ThemeMode; label: string; icon: typeof Moon }[] = [
  { mode: 'dark', label: 'Dark', icon: Moon },
  { mode: 'light', label: 'Light', icon: Sun },
  { mode: 'system', label: 'System', icon: Monitor },
]

function AppearanceSection({ mode, setMode }: { mode: ThemeMode; setMode: (m: ThemeMode) => void }): React.JSX.Element {
  return (
    <Section title="Appearance" description="Saved locally. Dark is the primary design; light is fully supported.">
      <div role="radiogroup" aria-label="Theme" className="bg-muted inline-flex rounded-lg p-1">
        {THEMES.map(({ mode: m, label, icon: Icon }) => (
          <button
            key={m}
            role="radio"
            aria-checked={mode === m}
            type="button"
            onClick={() => setMode(m)}
            className={cn(
              'relative flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-medium',
              mode === m ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {mode === m && (
              <motion.span layoutId="theme-pill" className="bg-card absolute inset-0 rounded-md shadow-sm ring-1 ring-border" />
            )}
            <Icon className="relative size-3.5" />
            <span className="relative">{label}</span>
          </button>
        ))}
      </div>
    </Section>
  )
}

function EngineSection(): React.JSX.Element {
  const status = useEngineStatus()
  const [info, setInfo] = useState<EngineInfo | null>(null)
  const [progress, setProgress] = useState<TaskProgress | null>(null)
  const [running, setRunning] = useState(false)
  const [outcome, setOutcome] = useState<string | null>(null)
  const taskIdRef = useRef<string | null>(null)

  useEffect(() => {
    if (status.state === 'ready') void window.muzi.engine.info().then(setInfo).catch(() => setInfo(null))
    else setInfo(null)
  }, [status.state])

  useEffect(
    () =>
      window.muzi.engine.onProgress((p) => {
        taskIdRef.current = p.taskId
        setProgress(p)
      }),
    [],
  )

  async function runDemo(): Promise<void> {
    setRunning(true)
    setOutcome(null)
    setProgress(null)
    const t0 = performance.now()
    const r = await window.muzi.engine.runDemoTask(5)
    const secs = ((performance.now() - t0) / 1000).toFixed(1)
    setOutcome(r.ok ? `Completed ${r.result?.steps} steps in ${secs}s` : r.cancelled ? `Cancelled after ${secs}s` : `Failed: ${r.error}`)
    setRunning(false)
    taskIdRef.current = null
  }

  return (
    <Section
      title="Audio engine"
      description="The local Python process that will separate vocals and extract pitch. Nothing leaves your computer."
    >
      <dl className="mb-4 grid grid-cols-[120px_1fr] gap-y-1.5 text-xs">
        <dt className="text-muted-foreground">Status</dt>
        <dd className="font-medium">
          {status.state}
          {status.detail && <span className="text-muted-foreground ml-2 font-normal">{status.detail}</span>}
        </dd>
        <dt className="text-muted-foreground">Python</dt>
        <dd className="font-mono">{info?.python ?? '—'}</dd>
        <dt className="text-muted-foreground">Engine</dt>
        <dd className="font-mono">{info ? `v${info.engineVersion} · ${info.platform}` : '—'}</dd>
      </dl>

      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => void runDemo()} disabled={running || status.state !== 'ready'}>
          <Play className="size-3.5" /> Run 5 s test task
        </Button>
        <Button
          onClick={() => taskIdRef.current && void window.muzi.engine.cancel(taskIdRef.current)}
          disabled={!running}
        >
          <Square className="size-3.5" /> Cancel
        </Button>
        <Button onClick={() => void window.muzi.engine.restart()}>
          <RotateCw className="size-3.5" /> Restart engine
        </Button>
      </div>

      {running && (
        <div className="mt-4 space-y-1.5">
          <div className="bg-muted h-1.5 overflow-hidden rounded-full">
            <motion.div
              className="h-full rounded-full bg-[linear-gradient(90deg,var(--primary),var(--accent))]"
              animate={{ width: `${Math.round((progress?.fraction ?? 0) * 100)}%` }}
              transition={{ ease: 'easeOut', duration: 0.2 }}
            />
          </div>
          <p className="text-muted-foreground font-mono text-[11px]">
            {progress ? `${progress.stage} · ${Math.round(progress.fraction * 100)}%` : 'starting…'}
          </p>
        </div>
      )}
      {outcome && <p className="mt-2 text-xs">{outcome}</p>}
    </Section>
  )
}

function PrivacySection(): React.JSX.Element {
  const [stats, setStats] = useState<{ count: number; bytes: number } | null>(null)
  const [confirm, setConfirm] = useState(false)
  const refresh = (): void => void window.muzi.sessions.recordingStats().then(setStats)
  useEffect(refresh, [])
  return (
    <Section title="Privacy" description="Muzi works offline and never uploads anything. Your songs, scores and recordings stay on this computer.">
      <div className="flex items-center justify-between gap-4 text-xs" data-testid="privacy-recordings">
        <span>
          Voice recordings:{' '}
          <span className="font-medium">
            {stats ? (stats.count ? `${stats.count} take${stats.count === 1 ? '' : 's'}, ${formatBytes(stats.bytes)}` : 'none') : '…'}
          </span>
          <span className="text-muted-foreground block text-[11px]">Only made when you switch on “Record voice” in the Studio.</span>
        </span>
        <Button disabled={!stats?.count} onClick={() => setConfirm(true)}>
          <Trash2 /> Delete all recordings
        </Button>
      </div>
      <ConfirmDialog
        open={confirm}
        title="Delete all voice recordings?"
        confirmLabel="Delete"
        destructive
        onCancel={() => setConfirm(false)}
        onConfirm={() => {
          setConfirm(false)
          void window.muzi.sessions.deleteAllRecordings().then(refresh)
        }}
      >
        {stats?.count} recording{stats?.count === 1 ? '' : 's'} will be permanently deleted. Your scores, reports and pitch lines are kept. This can't be undone.
      </ConfirmDialog>
    </Section>
  )
}

function AboutSection(): React.JSX.Element {
  const [info, setInfo] = useState<AppInfo | null>(null)
  useEffect(() => void window.muzi.app.info().then(setInfo), [])
  const rows: [string, string | undefined][] = [
    ['Muzi', info?.version],
    ['Electron', info?.electron],
    ['Chromium', info?.chrome],
    ['Node', info?.node],
    ['SQLite', info?.sqlite],
    ['Platform', info?.platform],
    ['Data folder', info?.dataDir],
  ]
  const [notices, setNotices] = useState<string | null>(null)
  return (
    <Section title="About" description="Versions and where Muzi keeps your data.">
      <dl className="grid grid-cols-[120px_1fr] gap-y-1.5 text-xs">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="font-mono break-all select-text">{v ?? '—'}</dd>
          </div>
        ))}
      </dl>
      <p className="text-muted-foreground mt-4 text-xs">
        Muzi is free, open-source software under the GNU GPL v3.0. It builds on many open-source projects and AI models.
      </p>
      <Button className="mt-2" onClick={() => (notices ? setNotices(null) : void window.muzi.app.notices().then(setNotices))}>
        {notices ? 'Hide' : 'Show'} open-source licences
      </Button>
      {notices && (
        <pre className="bg-muted/50 mt-3 max-h-80 overflow-auto rounded-lg p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap select-text">
          {notices}
        </pre>
      )}
    </Section>
  )
}

function ModelsSection(): React.JSX.Element | null {
  const setup = useSetupStatus()
  if (!setup) return null
  const quality = setup.models.find((m) => m.optional)
  const dev = setup.mode === 'dev'
  return (
    <Section
      title="AI models"
      description={dev ? 'Development build: the engine and models live in the repository’s engine folder.' : 'Downloaded once during setup. Muzi analyses songs offline with these.'}
    >
      <dl className="mb-4 grid grid-cols-[120px_1fr] gap-y-1.5 text-xs">
        {!dev && (
          <>
            <dt className="text-muted-foreground">Engine build</dt>
            <dd className="font-medium">
              {setup.installed ? (setup.installed.flavor === 'cu130' ? 'GPU (NVIDIA CUDA 13)' : 'CPU') : 'Not installed'}
              {setup.hardware && <span className="text-muted-foreground ml-2 font-normal">{setup.hardware.gpuName ?? 'no NVIDIA GPU'}</span>}
            </dd>
          </>
        )}
        {setup.models.map((m) => (
          <div key={m.id} className="contents">
            <dt className="text-muted-foreground">{m.optional ? 'Optional' : 'Required'}</dt>
            <dd className="flex items-center gap-1.5">
              {m.installed ? <CheckCircle2 className="text-on-pitch size-3.5" /> : <CircleDashed className="text-muted-foreground size-3.5" />}
              {m.label}
              <span className="text-muted-foreground font-mono">{formatBytes(m.bytes)}</span>
            </dd>
          </div>
        ))}
        {!dev && (
          <>
            <dt className="text-muted-foreground">Folder</dt>
            <dd className="font-mono break-all">{setup.dataDir}</dd>
          </>
        )}
      </dl>
      {!dev && (
        <div className="flex flex-wrap gap-2">
          {quality && !quality.installed && (
            <Button variant="primary" onClick={() => void window.muzi.setup.start({ includeQuality: true })}>
              <Download className="size-3.5" /> Add the Quality model ({formatBytes(quality.bytes)})
            </Button>
          )}
          <Button onClick={() => void window.muzi.setup.start({ includeQuality: !!quality?.installed })} title="Re-checks and re-downloads anything missing or damaged">
            <Wrench className="size-3.5" /> Repair setup
          </Button>
        </div>
      )}
    </Section>
  )
}

export function SettingsScreen({ mode, setMode }: { mode: ThemeMode; setMode: (m: ThemeMode) => void }): React.JSX.Element {
  return (
    <div className="h-full overflow-y-auto px-8 pt-6 pb-32">
      <div className="mx-auto max-w-2xl space-y-4">
        <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
        <AppearanceSection mode={mode} setMode={setMode} />
        <EngineSection />
        <ModelsSection />
        <PrivacySection />
        <AboutSection />
      </div>
    </div>
  )
}
