import { app, session, shell, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'

/** Origin the renderer is legitimately served from (dev server or packaged files). */
export function rendererOrigin(): string {
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) return new URL(devUrl).origin
  return pathToFileURL(join(app.getAppPath(), 'out', 'renderer')).href
}

function isTrustedUrl(url: string): boolean {
  const origin = rendererOrigin()
  return origin.startsWith('file:') ? url.startsWith(origin) : url.startsWith(origin + '/') || url === origin
}

/** Rejects IPC calls that don't come from our own renderer page. */
export function assertTrustedSender(event: IpcMainInvokeEvent): void {
  const url = event.senderFrame?.url ?? ''
  if (!isTrustedUrl(url)) throw new Error(`Blocked IPC from untrusted origin: ${url}`)
}

/** Locks down navigation, new windows and permissions for a window. */
export function hardenWindow(win: BrowserWindow): void {
  // Never open new Electron windows; send http(s) links to the user's browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })
  // The app is a single page: block any navigation away from it.
  win.webContents.on('will-navigate', (e, url) => {
    if (!isTrustedUrl(url)) e.preventDefault()
  })
}

/**
 * Session-wide permission policy. Only microphone access (audio-only media) is
 * allowed, and only for our own page; everything else (camera, geolocation,
 * notifications, etc.) is denied.
 */
export function configureSessionPermissions(): void {
  const ses = session.defaultSession
  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    const audioOnly =
      permission === 'media' &&
      'mediaTypes' in details &&
      (details.mediaTypes ?? []).every((t) => t === 'audio')
    callback(audioOnly && isTrustedUrl(wc.getURL()))
  })
  ses.setPermissionCheckHandler((_wc, permission, origin) => {
    return permission === 'media' && isTrustedUrl(origin)
  })
}
