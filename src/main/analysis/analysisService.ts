import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import type { AnalysisProgress, AnalysisSummary } from '@shared/ipc'
import type { SettingsStore } from '../db/settings'
import { CANCELLED_CODE, EngineError, type EngineClient } from '../engine/engineClient'
import type { LibraryStore } from '../library/libraryStore'
import type { LibraryPaths } from '../library/paths'

/** Bump when the engine's output format changes, so old results are redone. */
export const PIPELINE_VERSION = 1

interface Hooks {
  onChanged: () => void
  onProgress: (p: AnalysisProgress) => void
}

/**
 * Runs song analyses through the Python engine, one at a time, in request order.
 * The database tracks each song's status (none → queued → running → done/failed).
 */
export class AnalysisService {
  private queue: string[] = []
  private retried = new Set<string>() // songs already retried once after a GPU error
  private current: { songId: string; taskId: string } | null = null

  constructor(
    private readonly engine: EngineClient,
    private readonly store: LibraryStore,
    private readonly paths: LibraryPaths,
    private readonly settings: SettingsStore,
    private readonly hooks: Hooks,
  ) {
    engine.on('progress', (p) => {
      if (this.current && p.taskId === this.current.taskId) {
        hooks.onProgress({ songId: this.current.songId, fraction: p.fraction, stage: p.stage })
      }
    })
  }

  /** Call once at startup: clears statuses left over from a crash, and results whose files are gone. */
  recover(): void {
    this.store.resetInterruptedAnalyses()
    for (const s of this.store.list()) {
      if (s.analysisStatus === 'done' && !existsSync(this.paths.songFile(s.id, 'analysis/pitch.json'))) {
        this.store.setAnalysisStatus(s.id, 'none')
      }
    }
  }

  get(songId: string): AnalysisSummary | null {
    return this.store.getAnalysis(songId)
  }

  start(songId: string): void {
    const song = this.store.get(songId)
    if (!song) throw new Error('Song not found')
    if (this.queue.includes(songId) || this.current?.songId === songId) return
    this.queue.push(songId)
    this.store.setAnalysisStatus(songId, 'queued')
    this.hooks.onChanged()
    void this.pump()
  }

  async cancel(songId: string): Promise<void> {
    if (this.queue.includes(songId)) {
      this.queue = this.queue.filter((id) => id !== songId)
      this.restoreStatus(songId)
      this.hooks.onChanged()
    } else if (this.current?.songId === songId) {
      await this.engine.request('task.cancel', { taskId: this.current.taskId }).catch(() => {})
    }
  }

  /** After a cancel, go back to the previous result if there is one. */
  private restoreStatus(songId: string): void {
    this.store.setAnalysisStatus(songId, this.store.getAnalysis(songId) ? 'done' : 'none')
  }

  private async pump(): Promise<void> {
    if (this.current) return
    const songId = this.queue.shift()
    if (!songId) return
    const files = this.store.files(songId)
    if (!files) return void this.pump() // removed while queued

    const taskId = randomUUID()
    this.current = { songId, taskId }
    this.store.setAnalysisStatus(songId, 'running')
    this.hooks.onChanged()
    this.hooks.onProgress({ songId, fraction: 0, stage: 'Starting audio engine' })

    try {
      const summary = await this.engine.request<AnalysisSummary>(
        'analysis.run',
        {
          taskId,
          inputPath: this.paths.songFile(songId, files.audio),
          outputDir: this.paths.songFile(songId, 'analysis'),
          separator: this.settings.get('analysis.separator'),
        },
        0, // no timeout: long-running, cancellable
      )
      if (this.store.get(songId)) this.store.saveAnalysis(songId, summary, PIPELINE_VERSION)
      this.retried.delete(songId)
    } catch (err) {
      if (!this.store.get(songId)) {
        /* song removed meanwhile */
      } else if (err instanceof EngineError && err.code === CANCELLED_CODE) {
        this.restoreStatus(songId)
      } else if (/CUDA/i.test(String((err as Error)?.message)) && !this.retried.has(songId)) {
        // GPU hiccups (e.g. another app briefly grabbing the GPU) are usually transient: retry once
        console.warn(`[analysis] GPU error on ${songId}, retrying once:`, (err as Error).message)
        this.retried.add(songId)
        this.queue.unshift(songId)
        this.store.setAnalysisStatus(songId, 'queued')
      } else {
        this.retried.delete(songId)
        this.store.setAnalysisStatus(songId, 'failed', friendlyError(err))
      }
    } finally {
      this.current = null
      this.hooks.onChanged()
      void this.pump()
    }
  }
}

function friendlyError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err)
  if (/out of memory/i.test(msg)) return 'The GPU ran out of memory. Close other GPU-heavy apps and try again.'
  if (/not running|stopped unexpectedly/i.test(msg)) return 'The audio engine stopped during analysis. Try again.'
  if (/decode/i.test(msg)) return 'This audio file could not be decoded.'
  return msg.length > 200 ? msg.slice(0, 200) + '…' : msg
}
