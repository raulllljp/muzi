import { net, protocol } from 'electron'
import { existsSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import type { MediaKind } from '@shared/ipc'
import type { LibraryStore } from './library/libraryStore'
import { isSongId, type LibraryPaths } from './library/paths'

export const MEDIA_SCHEME = 'muzi-media'

type SongFiles = { audio: string; artwork: string | null }

/** The only files the renderer can reach, per kind; names never come from the URL. */
const KINDS: Record<MediaKind, (f: SongFiles) => string | null> = {
  audio: (f) => f.audio,
  cover: (f) => f.artwork,
  vocals: () => 'analysis/vocals.flac',
  instrumental: () => 'analysis/instrumental.flac',
  pitch: () => 'analysis/pitch.json',
}

/** Must run before app 'ready'. */
export function registerMediaScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: MEDIA_SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
    },
  ])
}

/**
 * Serves library files to the renderer:
 *   muzi-media://song/<songId>/audio   → the song's audio copy
 *   muzi-media://song/<songId>/cover   → its artwork
 * Only these two shapes are accepted, the id must exist in the database, and
 * file names come from the database (never from the URL), so the renderer
 * cannot use this to read arbitrary files.
 */
export function handleMediaProtocol(store: LibraryStore, paths: LibraryPaths): void {
  protocol.handle(MEDIA_SCHEME, async (request) => {
    const url = new URL(request.url)
    const [, songId, kind, ...rest] = url.pathname.split('/')
    if (url.host !== 'song' || rest.length || !isSongId(songId) || !kind || !Object.hasOwn(KINDS, kind)) {
      return new Response('Not found', { status: 404 })
    }
    const files = store.files(songId)
    const fileName = files && KINDS[kind as MediaKind](files)
    if (!fileName || !existsSync(paths.songFile(songId, fileName))) return new Response('Not found', { status: 404 })

    const upstream = await net.fetch(pathToFileURL(paths.songFile(songId, fileName)).toString())
    const headers = new Headers(upstream.headers)
    // The scheme is only reachable from inside Muzi's own session; the
    // renderer's origin is "null" in packaged builds, hence "*".
    headers.set('Access-Control-Allow-Origin', '*')
    // Analysis files change on re-analysis; source audio and artwork never do.
    headers.set('Cache-Control', kind === 'audio' || kind === 'cover' ? 'private, max-age=31536000, immutable' : 'no-cache')
    return new Response(upstream.body, { status: upstream.status, headers })
  })
}
