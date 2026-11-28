import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { KEY_MAX, KEY_MIN, SPEED_STEPS, variantKey, type VariantProgress } from '@shared/ipc'
import { CANCELLED_CODE, EngineError, type EngineClient } from '../engine/engineClient'
import type { LibraryStore } from '../library/libraryStore'
import type { LibraryPaths } from '../library/paths'

interface Job {
  taskId: string
  songId: string
  key: string
  done: Promise<string | null>
}

/**
 * Renders speed/key variants of a song's stems through the engine, one at a time:
 *  - asking again for the variant that is already rendering joins that render;
 *  - asking for a different one cancels the current render and waits for it to
 *    stop before starting (two renders never compete for the CPU).
 */
export class VariantService {
  private current: Job | null = null

  constructor(
    private readonly engine: EngineClient,
    private readonly store: LibraryStore,
    private readonly paths: LibraryPaths,
    onProgress: (p: VariantProgress) => void,
  ) {
    engine.on('progress', (p) => {
      if (this.current && p.taskId === this.current.taskId) {
        onProgress({ songId: this.current.songId, key: this.current.key, fraction: p.fraction, stage: p.stage })
      }
    })
  }

  static validate(speedPct: unknown, semitones: unknown): asserts speedPct is number {
    if (!SPEED_STEPS.includes(speedPct as (typeof SPEED_STEPS)[number])) throw new Error('Invalid speed')
    if (!Number.isInteger(semitones) || (semitones as number) < KEY_MIN || (semitones as number) > KEY_MAX) throw new Error('Invalid key')
  }

  async prepare(songId: string, speedPct: number, semitones: number): Promise<string | null> {
    const song = this.store.get(songId)
    if (!song || song.analysisStatus !== 'done') throw new Error('Analyse this song first')
    const key = variantKey(speedPct, semitones)
    if (existsSync(this.paths.songFile(songId, `analysis/variants/${key}/meta.json`))) return key

    if (this.current?.songId === songId && this.current.key === key) return this.current.done
    await this.cancel()

    const taskId = randomUUID()
    const done = this.engine
      .request('variant.render', { taskId, analysisDir: this.paths.songFile(songId, 'analysis'), speedPct, semitones }, 0)
      .then(() => key)
      .catch((err: unknown) => {
        if (err instanceof EngineError && err.code === CANCELLED_CODE) return null
        throw err
      })
      .finally(() => {
        if (this.current?.taskId === taskId) this.current = null
      })
    this.current = { taskId, songId, key, done }
    return done
  }

  /** Cancels the render in progress and waits until it has actually stopped. */
  async cancel(): Promise<void> {
    const c = this.current
    if (!c) return
    await this.engine.request('task.cancel', { taskId: c.taskId }).catch(() => {})
    await c.done.catch(() => {})
  }
}
