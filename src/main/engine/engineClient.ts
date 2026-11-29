import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { EventEmitter } from 'node:events'
import type { EngineStatus, TaskProgress } from '@shared/ipc'

/**
 * Supervises the Python audio engine as a child process.
 *
 * Protocol: JSON-RPC 2.0, one JSON object per line.
 *   main → engine (stdin):  {"jsonrpc":"2.0","id":1,"method":"engine.info","params":{}}
 *   engine → main (stdout): {"jsonrpc":"2.0","id":1,"result":{...}}
 *                           {"jsonrpc":"2.0","method":"task.progress","params":{...}}  (no id = notification)
 * stderr is for logs only and is never parsed.
 */

export interface EngineLaunch {
  python: string
  cwd: string
  args: string[]
  /** Extra environment variables for the engine process */
  env?: Record<string, string>
  /** Shown when the Python environment is missing */
  missingHint?: string
}

interface Pending {
  resolve: (v: unknown) => void
  reject: (e: Error) => void
  timer?: NodeJS.Timeout
}

export class EngineError extends Error {
  constructor(
    message: string,
    readonly code?: number,
  ) {
    super(message)
  }
}

/** JSON-RPC error code the engine uses when a task was cancelled. */
export const CANCELLED_CODE = -32800

const MAX_AUTO_RESTARTS = 3
const STARTUP_TIMEOUT_MS = 20_000

export interface EngineClientEvents {
  status: [EngineStatus]
  progress: [TaskProgress]
}

export class EngineClient extends EventEmitter<EngineClientEvents> {
  private proc: ChildProcess | null = null
  private nextId = 1
  private pending = new Map<number, Pending>()
  private status: EngineStatus = { state: 'stopped', restarts: 0 }
  private stopping = false
  private ready: Promise<void> | null = null

  constructor(private readonly launch: EngineLaunch) {
    super()
  }

  getStatus(): EngineStatus {
    return { ...this.status }
  }

  /** Starts the engine and resolves once it answers a handshake. */
  start(): Promise<void> {
    if (this.ready) return this.ready
    this.ready = this.spawnAndHandshake().catch((err: unknown) => {
      this.ready = null
      throw err
    })
    return this.ready
  }

  async restart(): Promise<void> {
    this.status.restarts = 0
    await this.stop()
    await this.start()
  }

  async stop(): Promise<void> {
    const proc = this.proc
    if (!proc) return
    this.stopping = true
    const exited = new Promise<void>((r) => proc.once('exit', () => r()))
    proc.stdin?.end() // the engine exits cleanly when stdin closes
    const killTimer = setTimeout(() => proc.kill(), 2000)
    await exited
    clearTimeout(killTimer)
    this.stopping = false
  }

  /** Sends a request. `timeoutMs` of 0 means no timeout (for long tasks). */
  async request<T>(method: string, params: object = {}, timeoutMs = 10_000): Promise<T> {
    await this.start()
    return this.send<T>(method, params, timeoutMs)
  }

  private send<T>(method: string, params: object, timeoutMs: number): Promise<T> {
    const proc = this.proc
    if (!proc?.stdin?.writable) {
      return Promise.reject(new EngineError('Audio engine is not running'))
    }
    const id = this.nextId++
    return new Promise<T>((resolve, reject) => {
      const entry: Pending = { resolve: resolve as (v: unknown) => void, reject }
      if (timeoutMs > 0) {
        entry.timer = setTimeout(() => {
          this.pending.delete(id)
          reject(new EngineError(`Engine request "${method}" timed out`))
        }, timeoutMs)
      }
      this.pending.set(id, entry)
      proc.stdin!.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
    })
  }

  private setStatus(next: Partial<EngineStatus>): void {
    this.status = { ...this.status, ...next }
    this.emit('status', this.getStatus())
  }

  private async spawnAndHandshake(): Promise<void> {
    if (!existsSync(this.launch.python)) {
      this.setStatus({
        state: 'unavailable',
        detail: this.launch.missingHint ?? `Python environment not found at ${this.launch.python}.`,
      })
      throw new EngineError('Python environment not found')
    }

    this.setStatus({ state: 'starting', detail: undefined })
    const proc = spawn(this.launch.python, this.launch.args, {
      cwd: this.launch.cwd,
      env: { ...process.env, ...this.launch.env, PYTHONUNBUFFERED: '1', PYTHONIOENCODING: 'utf-8' },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    })
    this.proc = proc

    createInterface({ input: proc.stdout! }).on('line', (line) => this.onLine(line))
    createInterface({ input: proc.stderr! }).on('line', (line) => console.log(`[engine] ${line}`))

    proc.on('error', (err) => {
      console.error('[engine] failed to start:', err)
    })
    proc.on('exit', (code, signal) => this.onExit(proc, code, signal))

    try {
      await this.send('engine.info', {}, STARTUP_TIMEOUT_MS)
      this.setStatus({ state: 'ready' })
    } catch (err) {
      proc.kill()
      this.setStatus({ state: 'crashed', detail: `Engine did not start: ${String(err)}` })
      throw err
    }
  }

  private onLine(line: string): void {
    let msg: {
      id?: number
      method?: string
      params?: unknown
      result?: unknown
      error?: { code: number; message: string }
    }
    try {
      msg = JSON.parse(line)
    } catch {
      console.warn('[engine] non-JSON output ignored:', line)
      return
    }

    if (msg.id === undefined) {
      if (msg.method === 'task.progress') this.emit('progress', msg.params as TaskProgress)
      return
    }

    const entry = this.pending.get(msg.id)
    if (!entry) return
    this.pending.delete(msg.id)
    if (entry.timer) clearTimeout(entry.timer)
    if (msg.error) entry.reject(new EngineError(msg.error.message, msg.error.code))
    else entry.resolve(msg.result)
  }

  private onExit(proc: ChildProcess, code: number | null, signal: NodeJS.Signals | null): void {
    if (this.proc !== proc) return
    this.proc = null
    this.ready = null
    for (const [, p] of this.pending) {
      if (p.timer) clearTimeout(p.timer)
      p.reject(new EngineError('Audio engine stopped unexpectedly'))
    }
    this.pending.clear()

    if (this.stopping) {
      this.setStatus({ state: 'stopped', detail: undefined })
      return
    }

    const detail = `Engine exited (code ${code ?? 'none'}${signal ? `, signal ${signal}` : ''})`
    if (this.status.restarts < MAX_AUTO_RESTARTS) {
      const attempt = this.status.restarts + 1
      this.setStatus({ state: 'crashed', detail: `${detail}. Restarting (${attempt}/${MAX_AUTO_RESTARTS})…`, restarts: attempt })
      setTimeout(() => void this.start().catch(() => {}), 500 * attempt)
    } else {
      this.setStatus({ state: 'crashed', detail: `${detail}. Use Restart in Settings to try again.` })
    }
  }
}
