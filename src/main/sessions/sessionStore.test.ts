import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SessionSaveRequest } from '@shared/ipc'
import { openDatabase } from '../db/database'
import { LibraryStore } from '../library/libraryStore'
import { LibraryPaths } from '../library/paths'
import { SessionStore, validateSave } from './sessionStore'

let tmp: string
let store: SessionStore
let library: LibraryStore
let paths: LibraryPaths
const SONG = '123e4567-e89b-42d3-a456-426614174000'

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'muzi-sess-'))
  const db = openDatabase('', ':memory:')
  library = new LibraryStore(db)
  library.insert({
    id: SONG, title: 'Song', artist: null, album: null, durationSec: 60, format: 'wav', codec: null, sampleRate: 44100,
    channels: 2, fileSize: 1, sha256: 'x', originalName: 'a.wav', sourcePath: 'a', artworkFile: null, importedAt: 1,
  })
  paths = new LibraryPaths(tmp)
  store = new SessionStore(db, paths)
})
afterEach(() => rmSync(tmp, { recursive: true, force: true }))

const req = (overall = 72): SessionSaveRequest => ({
  songId: SONG, startedAt: 1000, endedAt: 2000,
  result: { ok: true, overall, pitch: 0.8, timing: 0.7, coverage: 0.9, meanAbsCents: 30, medianSignedCents: -5, withinTolerance: 0.6, medianLagMs: 40, octaveShiftedShare: 0, scoredSec: 30, phrases: [], notes: [] },
  settings: { latencyMs: 240, octaveFree: true, toleranceCents: 40, zeroCreditCents: 120 },
  take: { hopSec: 0.01, startFrame: 100, midi: [60, null, 60.2], attempted: [1, 1, 1] },
})

describe('SessionStore', () => {
  it('saves, lists newest first, reads detail and take, removes', async () => {
    const a = await store.save(req(60))
    const b = await store.save({ ...req(80), startedAt: 5000, endedAt: 6000 })
    expect(store.list(SONG).map((s) => s.id)).toEqual([b.id, a.id])
    expect(store.get(a.id)?.result.medianLagMs).toBe(40)
    expect((await store.take(a.id))?.midi).toEqual([60, null, 60.2])
    await store.remove(a.id)
    expect(store.list().map((s) => s.id)).toEqual([b.id])
    expect(existsSync(paths.songFile(SONG, `sessions/${a.id}.json`))).toBe(false)
  })

  it('deleting the song deletes its sessions', async () => {
    await store.save(req())
    library.remove(SONG)
    expect(store.list()).toHaveLength(0)
  })

  it('rejects malformed or out-of-range data', () => {
    expect(() => validateSave({ ...req(), result: { ...req().result, overall: 140 } })).toThrow()
    expect(() => validateSave({ ...req(), take: { ...req().take, midi: [1e9], attempted: [1] } })).toThrow()
    expect(() => validateSave({ ...req(), take: { ...req().take, attempted: [1] } })).toThrow()
    expect(() => validateSave(req())).not.toThrow()
  })
})
