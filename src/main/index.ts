import { app, BrowserWindow, nativeTheme } from 'electron'
import { join } from 'node:path'
import { Events } from '@shared/ipc'
import { openDatabase, sqliteVersion } from './db/database'
import { SettingsStore } from './db/settings'
import { EngineClient } from './engine/engineClient'
import { resolveEngineLaunch } from './engine/launch'
import { registerIpc } from './ipc'
import { runSmokeTest } from './smokeTest'
import { configureSessionPermissions, hardenWindow } from './security'
import { applyTheme, backgroundFor, resolveTheme, titleBarOverlayFor } from './theme'

// Keep user data at %APPDATA%/Muzi regardless of dev or packaged build.
app.setName('Muzi')
app.setPath('userData', join(app.getPath('appData'), 'Muzi'))

let mainWindow: BrowserWindow | null = null

function createWindow(): BrowserWindow {
  const theme = resolveTheme()
  const win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    title: 'Muzi',
    backgroundColor: backgroundFor(theme),
    // Custom title bar: our own drawn bar, with native Windows controls overlaid.
    titleBarStyle: 'hidden',
    titleBarOverlay: titleBarOverlayFor(theme),
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
    },
  })

  hardenWindow(win)
  win.once('ready-to-show', () => win.show())

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) void win.loadURL(devUrl)
  else void win.loadFile(join(import.meta.dirname, '../renderer/index.html'))

  return win
}

// Only one Muzi window at a time; a second launch focuses the first.
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })

  void app.whenReady().then(() => {
    configureSessionPermissions()

    const db = openDatabase(app.getPath('userData'))
    const settings = new SettingsStore(db)
    const engine = new EngineClient(resolveEngineLaunch())

    nativeTheme.themeSource = settings.get('appearance.theme')
    registerIpc({ getWindow: () => mainWindow, settings, engine, sqlite: sqliteVersion(db) })

    nativeTheme.on('updated', () => {
      const resolved = applyTheme(settings.get('appearance.theme'), mainWindow)
      mainWindow?.webContents.send(Events.themeResolved, resolved)
    })

    mainWindow = createWindow()
    mainWindow.on('closed', () => (mainWindow = null))

    const smokeDir = process.env['MUZI_SMOKE_TEST']
    if (smokeDir && !app.isPackaged) {
      const win = mainWindow
      win.webContents.once('did-finish-load', () => void runSmokeTest(win, engine, smokeDir))
    }

    // Start the engine in the background; the UI shows its status as it changes.
    void engine.start().catch((err: unknown) => console.warn('[engine]', String(err)))

    let quitting = false
    app.on('before-quit', (e) => {
      if (quitting) return
      e.preventDefault()
      quitting = true
      void engine.stop().finally(() => {
        db.close()
        app.quit()
      })
    })
  })

  app.on('window-all-closed', () => app.quit())
}
