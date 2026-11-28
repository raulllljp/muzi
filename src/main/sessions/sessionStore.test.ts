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

  it('saves a voice recording, reports stats, serves its path, and deletes all', async () => {
    const s = await store.save(req())
    const pcm = new Int16Array(24_000).map((_, i) => Math.round(8000 * Math.sin(i / 10)))
    const info = await store.saveRecording(s.id, { sampleRate: 24_000, startSample: 48_000, pcm: pcm.buffer })
    expect(info.format).toBe('wav') // this store has no compressor
    expect(info.seconds).toBeCloseTo(1)
    expect(store.get(s.id)?.recording?.startSample).toBe(48_000)
    expect(store.list()[0]?.hasRecording).toBe(true)
    const path = store.recordingPath(SONG, s.id)!
    expect(existsSync(path)).toBe(true)
    expect(store.recordingPath('00000000-0000-4000-8000-000000000000', s.id)).toBeNull() // wrong song
    expect(store.recordingStats()).toEqual({ count: 1, bytes: info.bytes })
    expect(await store.deleteAllRecordings()).toBe(1)
    expect(existsSync(path)).toBe(false)
    expect(store.get(s.id)?.recording).toBeNull()
    expect(store.get(s.id)?.result.overall).toBe(72) // the score is kept
  })

  it('uses the compressor when available and removes the WAV', async () => {
    const db = openDatabase('', ':memory:')
    const lib = new LibraryStore(db)
    lib.insert({
      id: SONG, title: 'Song', artist: null, album: null, durationSec: 60, format: 'wav', codec: null, sampleRate: 44100,
      channels: 2, fileSize: 1, sha256: 'y', originalName: 'a.wav', sourcePath: 'a', artworkFile: null, importedAt: 1,
    })
    const st = new SessionStore(db, paths, async (wav, out) => {
      const { copyFile, stat } = await import('node:fs/promises')
      await copyFile(wav, out)
      return { bytes: (await stat(out)).size, sampleRate: 48_000 }
    })
    const s = await st.save(req())
    const info = await st.saveRecording(s.id, { sampleRate: 24_000, startSample: 24_000, pcm: new Int16Array(2400).buffer })
    expect(info.format).toBe('opus')
    expect(info.file.endsWith('.ogg')).toBe(true)
    expect(info.startSample).toBe(48_000) // rescaled to the stored rate: still 1.0 s
    expect(existsSync(paths.songFile(SONG, `sessions/${s.id}.voice.wav`))).toBe(false)
    await st.remove(s.id)
    expect(existsSync(paths.songFile(SONG, `sessions/${info.file}`))).toBe(false)
  })

  it('keeps the WAV when compression fails', async () => {
    const db = openDatabase('', ':memory:')
    new LibraryStore(db).insert({
      id: SONG, title: 'Song', artist: null, album: null, durationSec: 60, format: 'wav', codec: null, sampleRate: 44100,
      channels: 2, fileSize: 1, sha256: 'z', originalName: 'a.wav', sourcePath: 'a', artworkFile: null, importedAt: 1,
    })
    const st = new SessionStore(db, paths, async () => {
      throw new Error('engine down')
    })
    const s = await st.save(req())
    const info = await st.saveRecording(s.id, { sampleRate: 24_000, startSample: 0, pcm: new Int16Array(240).buffer })
    expect(info.format).toBe('wav')
    expect(existsSync(st.recordingPath(SONG, s.id)!)).toBe(true)
  })

  it('rejects bad recordings', async () => {
    const s = await store.save(req())
    await expect(store.saveRecording(s.id, { sampleRate: 24_000, startSample: -5, pcm: new Int16Array(10).buffer })).rejects.toThrow()
    await expect(store.saveRecording(s.id, { sampleRate: 1, startSample: 0, pcm: new Int16Array(10).buffer })).rejects.toThrow()
    await expect(store.saveRecording(s.id, { sampleRate: 24_000, startSample: 0, pcm: new ArrayBuffer(0) })).rejects.toThrow()
  })

  it('rejects malformed or out-of-range data', () => {
    expect(() => validateSave({ ...req(), result: { ...req().result, overall: 140 } })).toThrow()
    expect(() => validateSave({ ...req(), take: { ...req().take, midi: [1e9], attempted: [1] } })).toThrow()
    expect(() => validateSave({ ...req(), take: { ...req().take, attempted: [1] } })).toThrow()
    expect(() => validateSave(req())).not.toThrow()
  })
})
