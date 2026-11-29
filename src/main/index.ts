import { app, BrowserWindow, nativeTheme } from 'electron'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { Events } from '@shared/ipc'
import { openDatabase, sqliteVersion } from './db/database'
import { SettingsStore } from './db/settings'
import { EngineClient } from './engine/engineClient'
import { resolveEngineLaunch } from './engine/launch'
import { runtimeLayout } from './runtime/layout'
import { SetupService } from './runtime/setupService'
import { AnalysisService } from './analysis/analysisService'
import { SessionStore } from './sessions/sessionStore'
import { VariantService } from './analysis/variantService'
import { registerIpc } from './ipc'
import { Importer } from './library/importer'
import { LibraryStore } from './library/libraryStore'
import { LibraryPaths } from './library/paths'
import { handleMediaProtocol, registerMediaScheme } from './mediaProtocol'
import { runSmokeTest } from './smokeTest'
import { configureSessionPermissions, hardenWindow } from './security'
import { applyTheme, backgroundFor, resolveTheme, titleBarOverlayFor } from './theme'

// Keep user data at %APPDATA%/Muzi regardless of dev or packaged build.
// The smoke test uses a throwaway folder so it never touches your real library.
const smokeDir = !app.isPackaged ? process.env['MUZI_SMOKE_TEST'] : undefined
// Testing a fresh install (MUZI_RUNTIME_DIR, see runtime/layout.ts) also gets a throwaway library.
const runtimeTestDir = !app.isPackaged ? process.env['MUZI_RUNTIME_DIR'] : undefined
app.setName('Muzi')
app.setPath(
  'userData',
  smokeDir ? join(smokeDir, 'userdata') : runtimeTestDir ? join(runtimeTestDir, 'userdata') : join(app.getPath('appData'), 'Muzi'),
)
if (smokeDir) {
  // Keep rendering even when the test window is covered by other windows,
  // otherwise Chromium pauses animation frames and screenshots go stale.
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')
  app.commandLine.appendSwitch('disable-renderer-backgrounding')
  app.commandLine.appendSwitch('disable-background-timer-throttling')
  // A WAV file stands in for the microphone: the synthetic melody, voice only
  mkdirSync(smokeDir, { recursive: true })
  const fakeMic = join(smokeDir, 'fake-mic.wav')
  // Test-only helper, loaded on demand so it never runs in normal use
  const { writeMelodyWav } = await import('../../tests/helpers/wav')
  writeMelodyWav(fakeMic, undefined, 48_000, { drone: false })
  app.commandLine.appendSwitch('use-fake-device-for-media-stream')
  app.commandLine.appendSwitch('use-fake-ui-for-media-stream')
  app.commandLine.appendSwitch('use-file-for-fake-audio-capture', fakeMic)
}
registerMediaScheme()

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
      backgroundThrottling: !process.env['MUZI_SMOKE_TEST'],
    },
  })

  hardenWindow(win)
  win.once('ready-to-show', () => {
    if (smokeDir) {
      // The smoke test drives the UI with simulated input; keep the real mouse
      // and keyboard focus away from it (a stray click once navigated mid-test).
      win.showInactive()
      win.setIgnoreMouseEvents(true)
    } else win.show()
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  const hash = smokeDir ? 'smoke' : undefined // lets the smoke test reach test hooks
  if (devUrl) void win.loadURL(hash ? `${devUrl}#${hash}` : devUrl)
  else void win.loadFile(join(import.meta.dirname, '../renderer/index.html'), { hash })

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

  void app.whenReady().then(async () => {
    configureSessionPermissions()

    const db = openDatabase(app.getPath('userData'))
    const settings = new SettingsStore(db)
    const engine = new EngineClient(resolveEngineLaunch())
    const libraryPaths = new LibraryPaths(app.getPath('userData'))
    const library = new LibraryStore(db)
    const importer = new Importer(library, libraryPaths)
    // Called per request, after `sessions` below is created
    handleMediaProtocol(library, libraryPaths, (songId, sid) => sessions.recordingPath(songId, sid))
    void importer.adoptOrphans().then((songs) => {
      if (!songs.length) return
      console.log(`[library] recovered ${songs.length} song(s) from library folders`)
      mainWindow?.webContents.send(Events.libraryChanged, null)
    })

    const analysis = new AnalysisService(engine, library, libraryPaths, settings, {
      onChanged: () => mainWindow?.webContents.send(Events.libraryChanged, null),
      onProgress: (p) => mainWindow?.webContents.send(Events.analysisProgress, p),
    })
    analysis.recover()

    nativeTheme.themeSource = settings.get('appearance.theme')
    const sessions = new SessionStore(db, libraryPaths, (wavPath, outPath) =>
      engine.request<{ bytes: number; sampleRate: number }>('audio.compress', { inputPath: wavPath, outputPath: outPath }, 60_000),
    )
    const variants = new VariantService(engine, library, libraryPaths, (p) => mainWindow?.webContents.send(Events.variantProgress, p))
    const setup = new SetupService(runtimeLayout(), engine, settings, (s) => mainWindow?.webContents.send(Events.setupStatus, s))
    await setup.init()
    registerIpc({ getWindow: () => mainWindow, settings, engine, library, importer, analysis, sessions, variants, setup, sqlite: sqliteVersion(db) })

    nativeTheme.on('updated', () => {
      const resolved = applyTheme(settings.get('appearance.theme'), mainWindow)
      mainWindow?.webContents.send(Events.themeResolved, resolved)
    })

    mainWindow = createWindow()
    mainWindow.on('closed', () => (mainWindow = null))

    if (smokeDir) {
      const win = mainWindow
      win.webContents.once('did-finish-load', () => void runSmokeTest(win, engine, smokeDir))
    }

    // Start the engine in the background; the UI shows its status as it changes.
    // On a fresh install it waits until first-run setup has downloaded it.
    if (setup.isReady()) void engine.start().catch((err: unknown) => console.warn('[engine]', String(err)))
    // Dev-only: run setup unattended to test it (MUZI_SETUP_AUTOSTART=gpu|cpu)
    const autostart = runtimeTestDir ? process.env['MUZI_SETUP_AUTOSTART'] : undefined
    if (autostart && !setup.isReady()) {
      void setup.start({ includeQuality: autostart !== 'cpu', forceCpu: autostart === 'cpu' }).then((s) => {
        console.log(`[setup-test] ${s.state} ${s.error ?? ''} ${s.detail ?? ''}`)
        if (process.env['MUZI_SETUP_EXIT']) app.quit()
      })
    }

    let quitting = false
    app.on('before-quit', (e) => {
      if (quitting) return
      e.preventDefault()
      quitting = true
      void engine.stop().finally(() => {
        db.close()
        // app.exit preserves the exit code (the smoke test sets it on failure)
        app.exit(typeof process.exitCode === 'number' ? process.exitCode : 0)
      })
    })
  })

  app.on('window-all-closed', () => app.quit())
}
