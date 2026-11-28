import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../db/database'
import { Importer, sniffMatches } from './importer'
import { LibraryStore } from './libraryStore'
import { LibraryPaths } from './paths'
import { writeSineWav } from '../../../tests/helpers/wav'

let tmp: string
let importer: Importer
let store: LibraryStore
let paths: LibraryPaths

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'muzi-test-'))
  store = new LibraryStore(openDatabase('', ':memory:'))
  paths = new LibraryPaths(join(tmp, 'data'))
  importer = new Importer(store, paths)
})
afterEach(() => rmSync(tmp, { recursive: true, force: true }))

describe('Importer', () => {
  it('imports a WAV: copies it, reads duration and format, titles it from the file name', async () => {
    const src = join(tmp, 'My Song.wav')
    writeSineWav(src, { seconds: 3, sampleRate: 48_000, channels: 2 })

    const [outcome] = await importer.importMany([src])
    expect(outcome?.status).toBe('imported')
    if (outcome?.status !== 'imported') return
    const s = outcome.song
    expect(s.title).toBe('My Song')
    expect(s.format).toBe('wav')
    expect(s.durationSec).toBeCloseTo(3, 2)
    expect(s.sampleRate).toBe(48_000)
    expect(s.channels).toBe(2)
    expect(existsSync(paths.songFile(s.id, 'source.wav'))).toBe(true)
    expect(store.list()).toHaveLength(1)
  })

  it('recognises the same audio as a duplicate even under another name', async () => {
    const a = join(tmp, 'a.wav')
    writeSineWav(a)
    const b = join(tmp, 'renamed copy.wav')
    writeFileSync(b, readFileSync(a))

    const [first, second] = await importer.importMany([a, b])
    expect(first?.status).toBe('imported')
    expect(second?.status).toBe('duplicate')
    expect(store.list()).toHaveLength(1)
  })

  it('rejects a non-audio file disguised with an audio extension', async () => {
    const fake = join(tmp, 'notes.mp3')
    writeFileSync(fake, 'this is just text, not audio '.repeat(50))
    const [o] = await importer.importMany([fake])
    expect(o).toMatchObject({ status: 'failed', reason: expect.stringMatching(/real MP3/) })
    expect(existsSync(paths.root) ? readdirSync(paths.root) : []).toHaveLength(0)
  })

  it('rejects unsupported types, missing files and relative paths with clear reasons', async () => {
    const txt = join(tmp, 'readme.txt')
    writeFileSync(txt, 'hi')
    const outcomes = await importer.importMany([txt, join(tmp, 'missing.wav'), 'relative.wav'])
    expect(outcomes.map((o) => o.status)).toEqual(['failed', 'failed', 'failed'])
    expect(outcomes[0]).toMatchObject({ reason: expect.stringMatching(/Unsupported/) })
    expect(outcomes[1]).toMatchObject({ reason: 'File not found' })
    expect(outcomes[2]).toMatchObject({ reason: 'Not a valid file path' })
  })

  it('reports progress for each file', async () => {
    const a = join(tmp, 'a.wav')
    writeSineWav(a)
    const stages: string[] = []
    await importer.importMany([a], (p) => stages.push(p.stage))
    expect(stages[0]).toBe('checking')
    expect(stages.at(-1)).toBe('done')
  })

  it('remove deletes the record and Muzi’s copy but not the original', async () => {
    const src = join(tmp, 'keep-me.wav')
    writeSineWav(src)
    const [o] = await importer.importMany([src])
    if (o?.status !== 'imported') throw new Error('import failed')
    await importer.remove(o.song.id)
    expect(store.list()).toHaveLength(0)
    expect(existsSync(paths.songDir(o.song.id))).toBe(false)
    expect(existsSync(src)).toBe(true)
  })
})

describe('Importer.adoptOrphans (recovery after database loss)', () => {
  it('re-registers library folders in place with the same id, and is idempotent', async () => {
    const src = join(tmp, 'Lost Song.wav')
    writeSineWav(src, { seconds: 4 })
    const [o] = await importer.importMany([src])
    if (o?.status !== 'imported') throw new Error('import failed')

    // Simulate the database losing its records: fresh DB, same library folder
    const freshStore = new LibraryStore(openDatabase('', ':memory:'))
    const recoverer = new Importer(freshStore, paths)
    const recovered = await recoverer.adoptOrphans()
    expect(recovered).toHaveLength(1)
    expect(recovered[0]).toMatchObject({ id: o.song.id, format: 'wav' })
    expect(recovered[0]!.durationSec).toBeCloseTo(4, 2)
    expect(readdirSync(paths.root)).toHaveLength(1) // nothing copied

    expect(await recoverer.adoptOrphans()).toHaveLength(0)
  })

  it('ignores folders without audio and non-library names', async () => {
    const { mkdirSync } = await import('node:fs')
    mkdirSync(join(paths.root, 'not-a-uuid'), { recursive: true })
    mkdirSync(join(paths.root, '123e4567-e89b-42d3-a456-426614174000'), { recursive: true })
    expect(await importer.adoptOrphans()).toHaveLength(0)
  })
})

describe('database durability', () => {
  it('uses the rollback journal so commits land in the main file', () => {
    const db = openDatabase(tmp)
    const { journal_mode } = db.prepare('PRAGMA journal_mode').get() as { journal_mode: string }
    expect(journal_mode).toBe('delete')
    db.close()
  })
})

describe('sniffMatches', () => {
  const b = (s: string, pad = 16): Buffer => Buffer.concat([Buffer.from(s, 'latin1'), Buffer.alloc(pad)])
  it('accepts real signatures', () => {
    expect(sniffMatches('wav', b('RIFF\0\0\0\0WAVE'))).toBe(true)
    expect(sniffMatches('flac', b('fLaC'))).toBe(true)
    expect(sniffMatches('m4a', b('\0\0\0\x20ftypM4A '))).toBe(true)
    expect(sniffMatches('mp3', b('ID3\x04'))).toBe(true)
    expect(sniffMatches('mp3', Buffer.from([0xff, 0xfb, 0x90, 0x00]))).toBe(true)
  })
  it('rejects mismatches', () => {
    expect(sniffMatches('wav', b('fLaC'))).toBe(false)
    expect(sniffMatches('mp3', b('hello'))).toBe(false)
    expect(sniffMatches('m4a', b('RIFF'))).toBe(false)
  })
})

describe('LibraryPaths', () => {
  it('refuses ids and file names that could escape the library', () => {
    const p = new LibraryPaths(tmp)
    expect(() => p.songDir('../../etc')).toThrow()
    const id = '123e4567-e89b-42d3-a456-426614174000'
    expect(() => p.songFile(id, '../other/source.wav')).toThrow()
    expect(p.songFile(id, 'source.wav')).toContain(id)
  })
})
