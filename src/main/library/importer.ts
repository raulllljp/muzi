import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, mkdir, open, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, extname, isAbsolute } from 'node:path'
import { parseFile, selectCover } from 'music-metadata'
import {
  MAX_IMPORT_BYTES,
  SUPPORTED_AUDIO_EXTENSIONS,
  type AudioFormat,
  type ImportOutcome,
  type ImportProgress,
  type Song,
} from '@shared/ipc'
import type { LibraryStore } from './libraryStore'
import { isSongId, type LibraryPaths } from './paths'

export class ImportError extends Error {}

function audioFormatOf(path: string): AudioFormat | null {
  const ext = extname(path).slice(1).toLowerCase()
  return (SUPPORTED_AUDIO_EXTENSIONS as readonly string[]).includes(ext) ? (ext as AudioFormat) : null
}

/**
 * Checks the file's first bytes match its claimed format, so a renamed
 * non-audio file is rejected before we copy or parse it.
 */
export function sniffMatches(format: AudioFormat, head: Buffer): boolean {
  const ascii = (start: number, end: number): string => head.subarray(start, end).toString('latin1')
  switch (format) {
    case 'wav':
      return ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WAVE'
    case 'flac':
      return ascii(0, 4) === 'fLaC' || (ascii(0, 3) === 'ID3' && head.includes(Buffer.from('fLaC')))
    case 'm4a':
      return ascii(4, 8) === 'ftyp'
    case 'mp3':
      // ID3v2 tag, or an MPEG audio frame sync (11 set bits)
      return ascii(0, 3) === 'ID3' || (head[0] === 0xff && ((head[1] ?? 0) & 0xe0) === 0xe0)
  }
}

async function readHead(path: string, bytes = 4096): Promise<Buffer> {
  const fh = await open(path, 'r')
  try {
    const buf = Buffer.alloc(bytes)
    const { bytesRead } = await fh.read(buf, 0, bytes, 0)
    return buf.subarray(0, bytesRead)
  } finally {
    await fh.close()
  }
}

export function sha256File(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    createReadStream(path)
      .on('data', (chunk) => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('hex')))
  })
}

const COVER_EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }

function cleanTag(v: string | undefined | null): string | null {
  const t = v?.replace(/\0/g, '').trim()
  return t ? t.slice(0, 300) : null
}

export class Importer {
  constructor(
    private readonly store: LibraryStore,
    private readonly paths: LibraryPaths,
  ) {}

  /** Imports files one by one; never throws, every file gets an outcome. */
  async importMany(filePaths: string[], onProgress?: (p: ImportProgress) => void): Promise<ImportOutcome[]> {
    const outcomes: ImportOutcome[] = []
    for (const [index, path] of filePaths.entries()) {
      const fileName = basename(path)
      const report = (stage: ImportProgress['stage']): void =>
        onProgress?.({ index, total: filePaths.length, fileName, stage })
      try {
        outcomes.push(await this.importOne(path, report))
      } catch (err) {
        const reason = err instanceof ImportError ? err.message : `Unexpected error: ${(err as Error).message}`
        outcomes.push({ status: 'failed', fileName, reason })
      }
      report('done')
    }
    return outcomes
  }

  private async importOne(path: string, report: (s: ImportProgress['stage']) => void): Promise<ImportOutcome> {
    const fileName = basename(path)
    report('checking')

    if (!isAbsolute(path)) throw new ImportError('Not a valid file path')
    const format = audioFormatOf(path)
    if (!format) throw new ImportError(`Unsupported file type. Muzi supports ${SUPPORTED_AUDIO_EXTENSIONS.join(', ').toUpperCase()}.`)

    const info = await stat(path).catch(() => null)
    if (!info?.isFile()) throw new ImportError('File not found')
    if (info.size === 0) throw new ImportError('File is empty')
    if (info.size > MAX_IMPORT_BYTES) throw new ImportError(`File is larger than ${MAX_IMPORT_BYTES / 1024 / 1024} MB`)
    if (!sniffMatches(format, await readHead(path))) {
      throw new ImportError(`This doesn't look like a real ${format.toUpperCase()} file`)
    }

    const sha256 = await sha256File(path)
    const existing = this.store.findByHash(sha256)
    if (existing) return { status: 'duplicate', fileName, song: existing }

    report('reading tags')
    let meta
    try {
      meta = await parseFile(path, { duration: true })
    } catch {
      throw new ImportError('Could not read this audio file (it may be damaged)')
    }
    const durationSec = meta.format.duration ?? 0
    if (!(durationSec > 1)) throw new ImportError('Could not determine the song length')
    const codec = cleanTag(meta.format.codec)
    if (codec && /alac/i.test(codec)) {
      throw new ImportError('Apple Lossless (ALAC) M4A files are not supported yet')
    }

    report('copying')
    const id = randomUUID()
    const dir = this.paths.songDir(id)
    await mkdir(dir, { recursive: true })
    try {
      const target = this.paths.songFile(id, `source.${format}`)
      await copyFile(path, target + '.part')
      await rename(target + '.part', target)

      let artworkFile: string | null = null
      const cover = selectCover(meta.common.picture)
      const coverExt = cover ? COVER_EXT[cover.format.toLowerCase()] : undefined
      if (cover && coverExt && cover.data.length < 10 * 1024 * 1024) {
        artworkFile = `cover.${coverExt}`
        await writeFile(this.paths.songFile(id, artworkFile), cover.data)
      }

      const song = this.store.insert({
        id,
        title: cleanTag(meta.common.title) ?? basename(path, extname(path)),
        artist: cleanTag(meta.common.artist ?? meta.common.albumArtist),
        album: cleanTag(meta.common.album),
        durationSec,
        format,
        codec,
        sampleRate: meta.format.sampleRate ?? null,
        channels: meta.format.numberOfChannels ?? null,
        fileSize: info.size,
        sha256,
        originalName: fileName,
        sourcePath: path,
        artworkFile,
        importedAt: Date.now(),
      })
      return { status: 'imported', fileName, song }
    } catch (err) {
      await rm(dir, { recursive: true, force: true })
      throw err
    }
  }

  /**
   * Re-registers song folders that have an audio file but no database record
   * (e.g. after a database loss). Works in place: re-reads tags and artwork,
   * copies nothing, deletes nothing. Returns the recovered songs.
   */
  async adoptOrphans(): Promise<Song[]> {
    const known = new Set(this.store.list().map((s) => s.id))
    const entries = await readdir(this.paths.root, { withFileTypes: true }).catch(() => [])
    const recovered: Song[] = []
    for (const entry of entries) {
      if (!entry.isDirectory() || !isSongId(entry.name) || known.has(entry.name)) continue
      const id = entry.name
      try {
        const files = await readdir(this.paths.songDir(id))
        const source = files.find((f) => /^source\.(mp3|wav|flac|m4a)$/.test(f))
        if (!source) continue
        const path = this.paths.songFile(id, source)
        const format = extname(source).slice(1) as AudioFormat
        const info = await stat(path)
        const sha256 = await sha256File(path)
        if (this.store.findByHash(sha256)) continue // same audio already registered elsewhere
        const meta = await parseFile(path, { duration: true })
        const durationSec = meta.format.duration ?? 0
        if (!(durationSec > 1)) continue

        let artworkFile: string | null = files.find((f) => /^cover\.(jpg|png|webp)$/.test(f)) ?? null
        const cover = selectCover(meta.common.picture)
        const coverExt = cover ? COVER_EXT[cover.format.toLowerCase()] : undefined
        if (!artworkFile && cover && coverExt && cover.data.length < 10 * 1024 * 1024) {
          artworkFile = `cover.${coverExt}`
          await writeFile(this.paths.songFile(id, artworkFile), cover.data)
        }
        const title = cleanTag(meta.common.title) ?? 'Recovered song'
        recovered.push(
          this.store.insert({
            id,
            title,
            artist: cleanTag(meta.common.artist ?? meta.common.albumArtist),
            album: cleanTag(meta.common.album),
            durationSec,
            format,
            codec: cleanTag(meta.format.codec),
            sampleRate: meta.format.sampleRate ?? null,
            channels: meta.format.numberOfChannels ?? null,
            fileSize: info.size,
            sha256,
            originalName: `${title}.${format}`,
            sourcePath: '(recovered from library folder)',
            artworkFile,
            importedAt: info.mtimeMs,
          }),
        )
      } catch (err) {
        console.warn(`[library] could not recover folder ${id}:`, err)
      }
    }
    return recovered
  }

  /** Removes the song record and Muzi's copy. The user's original file is untouched. */
  async remove(songId: string): Promise<void> {
    const dir = this.paths.songDir(songId)
    this.store.remove(songId)
    await rm(dir, { recursive: true, force: true })
  }
}
