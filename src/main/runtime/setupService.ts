import { net } from 'electron'
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync, statSync } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { once } from 'node:events'
import { dirname, join } from 'node:path'
import type { SetupFlavor, SetupHardware, SetupStartOptions, SetupStatus, SetupStepId } from '@shared/ipc'
import type { EngineClient } from '../engine/engineClient'
import type { SettingsStore } from '../db/settings'
import { MIN_CUDA13_DRIVER, MODEL_FILES, RUNTIME_BYTES, SETUP_VERSION, type ModelFile } from './manifest'
import type { RuntimeLayout } from './layout'

interface Marker {
  version: number
  flavor: SetupFlavor
  completedAt: string
}

/** Share of the progress bar each step gets */
const WEIGHTS: Record<SetupStepId, [number, number]> = {
  runtime: [0, 0.55],
  models: [0.55, 0.95],
  verify: [0.95, 1],
}

class Cancelled extends Error {}

/** Asks the NVIDIA driver what GPU this PC has (nvidia-smi ships with every NVIDIA driver). */
export function detectHardware(): Promise<SetupHardware> {
  return new Promise((resolve) => {
    execFile('nvidia-smi', ['--query-gpu=name,driver_version', '--format=csv,noheader'], { timeout: 8000, windowsHide: true }, (err, stdout) => {
      const first = (!err ? stdout.trim().split(/\r?\n/)[0] : '') ?? ''
      const [name, driver] = first.split(',').map((s) => s.trim())
      if (!name || !driver) {
        resolve({ flavor: 'cpu', gpuName: null, driverVersion: null, reason: 'No NVIDIA graphics card found, so Muzi will use your processor.' })
        return
      }
      const major = Number.parseInt(driver, 10)
      if (!(major >= MIN_CUDA13_DRIVER)) {
        resolve({
          flavor: 'cpu',
          gpuName: name,
          driverVersion: driver,
          reason: `Your NVIDIA driver (${driver}) is too old for GPU acceleration (needs ${MIN_CUDA13_DRIVER}+). Muzi will use your processor; update the driver and run setup again to use the GPU.`,
        })
        return
      }
      resolve({ flavor: 'cu130', gpuName: name, driverVersion: driver, reason: `Found ${name}, so Muzi will use it to analyse songs quickly.` })
    })
  })
}

export class SetupService {
  private hardware: SetupHardware | null = null
  private marker: Marker | null = null
  private state: SetupStatus['state'] = 'idle'
  private step: SetupStepId | null = null
  private fraction = 0
  private detail: string | null = null
  private error: string | null = null
  private abort: AbortController | null = null
  private child: ChildProcess | null = null
  private running: Promise<SetupStatus> | null = null

  constructor(
    private readonly layout: RuntimeLayout,
    private readonly engine: EngineClient,
    private readonly settings: SettingsStore,
    private readonly onStatus: (s: SetupStatus) => void,
  ) {}

  /** Reads what is installed. Cheap: file sizes only (hashes are checked on download). */
  async init(): Promise<void> {
    if (this.layout.mode === 'dev') return
    try {
      const m = JSON.parse(await readFile(this.layout.marker, 'utf8')) as Marker
      this.marker = m.version === SETUP_VERSION ? m : null
    } catch {
      this.marker = null
    }
    this.hardware = await detectHardware()
  }

  private modelInstalled(f: ModelFile): boolean {
    const p = join(this.layout.models, ...f.path.split('/'))
    try {
      return statSync(p).size === f.bytes
    } catch {
      return false
    }
  }

  isReady(): boolean {
    if (this.layout.mode === 'dev') return true
    return !!this.marker && existsSync(this.layout.python) && MODEL_FILES.every((f) => f.optional || this.modelInstalled(f))
  }

  status(): SetupStatus {
    const flavor = this.hardware?.flavor ?? 'cpu'
    return {
      mode: this.layout.mode,
      needed: !this.isReady(),
      state: this.state,
      hardware: this.hardware,
      installed: this.marker ? { flavor: this.marker.flavor, completedAt: this.marker.completedAt } : null,
      models: MODEL_FILES.map((f) => ({
        id: f.id,
        label: f.label,
        bytes: f.bytes,
        optional: f.optional,
        installed: this.layout.mode === 'dev' ? existsSync(join(this.layout.models, ...f.path.split('/'))) : this.modelInstalled(f),
      })),
      runtimeBytes: RUNTIME_BYTES[flavor],
      step: this.step,
      fraction: this.fraction,
      detail: this.detail,
      error: this.error,
      dataDir: this.layout.root,
    }
  }

  /** `local` is the progress within the current step (0..1) */
  private emit(patch: { step?: SetupStepId | null; local?: number; detail?: string | null } = {}): void {
    if (patch.step !== undefined) this.step = patch.step
    if (patch.detail !== undefined) this.detail = patch.detail
    if (patch.local !== undefined && this.step) {
      const [a, b] = WEIGHTS[this.step]
      this.fraction = a + (b - a) * Math.min(1, Math.max(0, patch.local))
    }
    const st = this.status()
    if (process.env['MUZI_SETUP_AUTOSTART']) console.log(`[setup] ${st.step ?? '-'} ${(st.fraction * 100).toFixed(1)}% ${st.detail ?? ''}`)
    this.onStatus(st)
  }

  start(opts: SetupStartOptions): Promise<SetupStatus> {
    if (this.layout.mode === 'dev') return Promise.resolve(this.status())
    if (this.running) return this.running
    this.running = this.run(opts).finally(() => (this.running = null))
    return this.running
  }

  cancel(): void {
    this.abort?.abort()
    this.child?.kill()
  }

  private async run(opts: SetupStartOptions): Promise<SetupStatus> {
    this.abort = new AbortController()
    const signal = this.abort.signal
    this.state = 'running'
    this.error = null
    this.fraction = 0
    try {
      this.hardware = await detectHardware()
      const flavor: SetupFlavor = opts.forceCpu ? 'cpu' : this.hardware.flavor
      // A repair replaces the Python environment the engine is running from.
      await this.engine.stop()
      // Invalidate first: if anything below fails, the next launch runs setup again.
      this.marker = null
      await rm(this.layout.marker, { force: true })
      // On a fresh PC the data folder doesn't exist yet. uv runs inside it, and Windows
      // reports a missing working folder as "uv.exe not found" (ENOENT).
      await mkdir(this.layout.root, { recursive: true })

      this.emit({ step: 'runtime', local: 0, detail: 'Getting Python ready…' })
      // Antivirus scanners can briefly lock freshly unpacked files ("Access is denied");
      // uv keeps finished downloads in its cache, so a retry continues where it stopped.
      for (let attempt = 1; ; attempt++) {
        try {
          await this.installRuntime(flavor, signal)
          break
        } catch (err) {
          if (err instanceof Cancelled || signal.aborted || attempt >= 3) throw err
          console.warn(`[setup] uv attempt ${attempt} failed, retrying: ${String(err)}`)
          this.emit({ detail: 'A file was busy; trying again…' })
          await new Promise((r) => setTimeout(r, 3000))
        }
      }

      this.emit({ step: 'models', local: 0, detail: 'Downloading AI models…' })
      const wanted = MODEL_FILES.filter((f) => !f.optional || opts.includeQuality)
      const total = wanted.reduce((n, f) => n + f.bytes, 0)
      let done = 0
      for (const f of wanted) {
        if (this.modelInstalled(f) && (await sha256File(this.modelPath(f))) === f.sha256) {
          done += f.bytes
          continue
        }
        const base = done
        await downloadVerified(f.url, this.modelPath(f), f, signal, (bytes) =>
          this.emit({ local: (base + bytes) / total, detail: `${f.label} · ${mb(bytes)} of ${mb(f.bytes)}` }),
        )
        done += f.bytes
      }

      this.emit({ step: 'verify', local: 0, detail: 'Starting the audio engine…' })
      await this.engine.start()
      const dev = await this.engine.request<{ device: string; name: string }>('engine.device', {}, 120_000)
      if (flavor === 'cu130' && dev.device !== 'cuda') {
        console.warn('[setup] GPU build installed but CUDA is unavailable; analysis will use the CPU')
      }

      const marker: Marker = { version: SETUP_VERSION, flavor, completedAt: new Date().toISOString() }
      await writeFile(this.layout.marker, JSON.stringify(marker, null, 2))
      this.marker = marker
      // On the CPU (or without the Quality model) the Fast separator is the sensible default.
      if (flavor === 'cpu' || !opts.includeQuality) this.settings.set('analysis.separator', 'demucs')
      // The download cache is only needed during installation (it can be several GB).
      this.emit({ local: 0.5, detail: 'Tidying up…' })
      await rm(this.layout.uvCache, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined)

      this.state = 'done'
      this.fraction = 1
      this.emit({ step: null, detail: `Ready · running on ${dev.name}` })
    } catch (err) {
      const cancelled = err instanceof Cancelled || signal.aborted
      this.state = cancelled ? 'idle' : 'failed'
      this.error = cancelled ? null : friendly(err)
      this.emit({ step: null, detail: cancelled ? 'Setup was cancelled. Nothing is lost — start again any time.' : null })
    } finally {
      this.abort = null
      this.child = null
    }
    return this.status()
  }

  private modelPath(f: ModelFile): string {
    return join(this.layout.models, ...f.path.split('/'))
  }

  /** `uv sync`: downloads CPython 3.12 and the locked packages into the per-user runtime folder. */
  private installRuntime(flavor: SetupFlavor, signal: AbortSignal): Promise<void> {
    const l = this.layout
    return new Promise((resolve, reject) => {
      if (signal.aborted) return reject(new Cancelled())
      const args = ['sync', '--project', l.engineSrc, '--frozen', '--no-dev', '--extra', flavor, '--python', '3.12']
      const child = spawn(l.uv ?? 'uv', args, {
        cwd: l.root,
        windowsHide: true,
        env: {
          ...process.env,
          UV_PROJECT_ENVIRONMENT: l.venv,
          UV_PYTHON_INSTALL_DIR: l.pythonInstalls,
          UV_CACHE_DIR: l.uvCache,
          UV_PYTHON_DOWNLOADS: 'automatic',
          UV_NO_PROGRESS: '1',
          NO_COLOR: '1',
        },
      })
      this.child = child
      // Progress by bytes against the expected total, so the bar never moves backwards
      const expected = RUNTIME_BYTES[flavor]
      const sizes = new Map<string, number>()
      let doneBytes = 0
      const tail: string[] = []
      const onLine = (line: string): void => {
        const t = line.trim()
        if (!t) return
        tail.push(t)
        if (tail.length > 30) tail.shift()
        const start = /^Downloading (\S+).*\(([\d.]+)\s*([KMG])iB\)/.exec(t)
        if (start) sizes.set(start[1]!, Number(start[2]) * { K: 2 ** 10, M: 2 ** 20, G: 2 ** 30 }[start[3] as 'K' | 'M' | 'G'])
        const fin = /^Downloaded (\S+)/.exec(t)
        if (fin) doneBytes += sizes.get(fin[1]!) ?? 0
        const m = /^(Downloading|Downloaded|Installed|Prepared|Resolved)\s+(.*)$/.exec(t)
        const local = /^Installed/.test(t) ? 1 : Math.min(0.95, doneBytes / expected)
        if (m) this.emit({ local: Math.max(local, this.step === 'runtime' ? (this.fraction - WEIGHTS.runtime[0]) / (WEIGHTS.runtime[1] - WEIGHTS.runtime[0]) : 0), detail: `${m[1]} ${m[2]}` })
      }
      let buf = ''
      const feed = (chunk: Buffer): void => {
        buf += chunk.toString('utf8')
        const lines = buf.split(/\r?\n|\r/)
        buf = lines.pop() ?? ''
        lines.forEach(onLine)
      }
      child.stdout?.on('data', feed)
      child.stderr?.on('data', feed)
      child.on('error', (e) => reject(new Error(`Could not start the installer (uv): ${e.message}`)))
      child.on('exit', (code) => {
        if (buf) onLine(buf)
        if (signal.aborted) return reject(new Cancelled())
        if (code === 0) resolve()
        else {
          console.warn('[setup] uv failed:\n' + tail.join('\n'))
          reject(new Error(`Installing Python packages failed (code ${code}). ${tail.slice(-3).join(' ')}`))
        }
      })
    })
  }
}

function mb(bytes: number): string {
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : `${Math.round(bytes / 1e6)} MB`
}

function friendly(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err)
  if (/ENOTFOUND|ECONNRESET|ETIMEDOUT|ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|network/i.test(msg))
    return 'Could not reach the download server. Check your internet connection and try again — finished downloads are kept.'
  if (/ENOSPC/i.test(msg)) return 'Your disk is full. Free some space and try again.'
  return msg
}

export async function sha256File(path: string): Promise<string> {
  const h = createHash('sha256')
  for await (const chunk of createReadStream(path)) h.update(chunk as Buffer)
  return h.digest('hex')
}

/**
 * Downloads to `<dest>.part` (resuming a previous partial download), checks size
 * and SHA-256, then moves it into place. A mismatch deletes the file.
 */
export async function downloadVerified(
  url: string,
  dest: string,
  expected: { bytes: number; sha256: string },
  signal: AbortSignal,
  onBytes: (bytes: number) => void,
): Promise<void> {
  await mkdir(dirname(dest), { recursive: true })
  const part = dest + '.part'
  const hash = createHash('sha256')
  let have = 0
  if (existsSync(part)) {
    have = statSync(part).size
    if (have >= expected.bytes) {
      await rm(part, { force: true })
      have = 0
    } else {
      for await (const chunk of createReadStream(part)) hash.update(chunk as Buffer)
    }
  }

  const res = await net.fetch(url, { signal, headers: have ? { Range: `bytes=${have}-` } : {} })
  if (!res.ok || !res.body) throw new Error(`Download failed (${res.status}) for ${url}`)
  const resumed = res.status === 206 && have > 0
  const out = createWriteStream(part, { flags: resumed ? 'a' : 'w' })
  let got = resumed ? have : 0
  const h = resumed ? hash : createHash('sha256')
  try {
    let lastTick = 0
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      if (signal.aborted) throw new Cancelled()
      h.update(chunk)
      got += chunk.byteLength
      if (!out.write(chunk)) await once(out, 'drain')
      const now = Date.now()
      if (now - lastTick > 150) {
        lastTick = now
        onBytes(got)
      }
    }
  } finally {
    out.end()
    await once(out, 'close')
  }
  if (signal.aborted) throw new Cancelled()
  const digest = h.digest('hex')
  if (got !== expected.bytes || digest !== expected.sha256) {
    await rm(part, { force: true })
    throw new Error(`The downloaded file did not match its checksum (${url}). Please try again.`)
  }
  await rm(dest, { force: true })
  await rename(part, dest)
  onBytes(got)
}
