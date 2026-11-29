import { app, dialog, ipcMain, type BrowserWindow, type IpcMainInvokeEvent, type OpenDialogOptions } from 'electron'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  Events,
  Invoke,
  SUPPORTED_AUDIO_EXTENSIONS,
  type AppInfo,
  type EngineInfo,
  type ImportOutcome,
  type RecordingUpload,
  type TaskResult,
  type ThemeMode,
} from '@shared/ipc'
import type { AnalysisService } from './analysis/analysisService'
import { VariantService } from './analysis/variantService'
import { validateSave, type SessionStore } from './sessions/sessionStore'
import type { Importer } from './library/importer'
import type { LibraryStore } from './library/libraryStore'
import { isSongId } from './library/paths'
import type { SettingsStore } from './db/settings'
import { isSettingKey } from './db/settings'
import { CANCELLED_CODE, EngineError, type EngineClient } from './engine/engineClient'
import type { SetupService } from './runtime/setupService'
import { assertTrustedSender } from './security'
import { applyTheme } from './theme'

interface Deps {
  getWindow: () => BrowserWindow | null
  settings: SettingsStore
  engine: EngineClient
  library: LibraryStore
  importer: Importer
  analysis: AnalysisService
  sessions: SessionStore
  variants: VariantService
  setup: SetupService
  sqlite: string
}

/** Registers a handler that first verifies the caller is our own renderer. */
function handle<A extends unknown[], R>(
  channel: string,
  fn: (event: IpcMainInvokeEvent, ...args: A) => R | Promise<R>,
): void {
  ipcMain.handle(channel, (event, ...args) => {
    assertTrustedSender(event)
    return fn(event, ...(args as A))
  })
}

function isThemeMode(v: unknown): v is ThemeMode {
  return v === 'dark' || v === 'light' || v === 'system'
}

export function registerIpc({ getWindow, settings, engine, library, importer, analysis, sessions, variants, setup, sqlite }: Deps): void {
  const send = (channel: string, payload: unknown): void => {
    const win = getWindow()
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload)
  }

  engine.on('status', (s) => send(Events.engineStatus, s))
  engine.on('progress', (p) => send(Events.taskProgress, p))

  handle(Invoke.appInfo, (): AppInfo => ({
    version: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    sqlite,
    platform: `${process.platform} ${process.arch}`,
    dataDir: app.getPath('userData'),
  }))

  handle(Invoke.appNotices, async () => {
    const file = app.isPackaged ? join(process.resourcesPath, 'THIRD_PARTY_NOTICES.md') : join(app.getAppPath(), 'THIRD_PARTY_NOTICES.md')
    return readFile(file, 'utf8').catch(() => 'Notices file not found.')
  })
  handle(Invoke.setupStatus, () => setup.status())
  handle(Invoke.setupStart, (_e, opts: unknown) => {
    const o = (opts ?? {}) as Record<string, unknown>
    return setup.start({ includeQuality: o['includeQuality'] === true, forceCpu: o['forceCpu'] === true })
  })
  handle(Invoke.setupCancel, () => setup.cancel())

  handle(Invoke.settingsGet, (_e, key: unknown) => {
    if (!isSettingKey(key)) throw new Error('Unknown setting')
    return settings.get(key)
  })

  handle(Invoke.settingsSet, (_e, key: unknown, value: unknown) => {
    if (!isSettingKey(key)) throw new Error('Unknown setting')
    settings.set(key, value)
  })

  handle(Invoke.themeApply, (_e, mode: unknown) => {
    if (!isThemeMode(mode)) throw new Error('Invalid theme mode')
    settings.set('appearance.theme', mode)
    return applyTheme(mode, getWindow())
  })

  handle(Invoke.engineStatus, () => engine.getStatus())

  handle(Invoke.engineInfo, () => engine.request<EngineInfo>('engine.info'))

  handle(Invoke.engineRestart, async () => {
    await engine.restart().catch(() => {})
    return engine.getStatus()
  })

  handle(Invoke.engineDemoTask, async (_e, seconds: unknown): Promise<TaskResult<{ steps: number }>> => {
    if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 1 || seconds > 60) {
      throw new Error('seconds must be between 1 and 60')
    }
    const taskId = randomUUID()
    try {
      const result = await engine.request<{ steps: number }>('demo.run', { taskId, seconds }, 0)
      return { taskId, ok: true, result }
    } catch (err) {
      const cancelled = err instanceof EngineError && err.code === CANCELLED_CODE
      return { taskId, ok: false, cancelled, error: cancelled ? undefined : String((err as Error).message) }
    }
  })

  handle(Invoke.engineCancel, async (_e, taskId: unknown) => {
    if (typeof taskId !== 'string' || taskId.length > 64) throw new Error('Invalid task id')
    return engine.request<boolean>('task.cancel', { taskId })
  })

  // -- Library ---------------------------------------------------------------
  const runImport = async (paths: string[]): Promise<ImportOutcome[]> => {
    const outcomes = await importer.importMany(paths, (p) => send(Events.importProgress, p))
    if (outcomes.some((o) => o.status === 'imported')) send(Events.libraryChanged, null)
    return outcomes
  }

  handle(Invoke.libraryList, () => library.list())

  handle(Invoke.libraryImportDialog, async () => {
    const win = getWindow()
    const options: OpenDialogOptions = {
      title: 'Import songs',
      buttonLabel: 'Import',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Audio', extensions: [...SUPPORTED_AUDIO_EXTENSIONS] }],
    }
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    return result.canceled ? [] : runImport(result.filePaths)
  })

  handle(Invoke.libraryImportPaths, (_e, paths: unknown) => {
    if (!Array.isArray(paths) || paths.length > 200 || !paths.every((p) => typeof p === 'string' && p.length < 1024)) {
      throw new Error('Invalid file list')
    }
    return runImport(paths)
  })

  handle(Invoke.libraryRemove, async (_e, songId: unknown) => {
    if (!isSongId(songId)) throw new Error('Invalid song id')
    await analysis.cancel(songId)
    await importer.remove(songId)
    send(Events.libraryChanged, null)
  })

  handle(Invoke.libraryMarkPlayed, (_e, songId: unknown) => {
    if (!isSongId(songId)) throw new Error('Invalid song id')
    library.markPlayed(songId)
  })

  // -- Analysis ----------------------------------------------------------------
  handle(Invoke.analysisStart, (_e, songId: unknown) => {
    if (!isSongId(songId)) throw new Error('Invalid song id')
    analysis.start(songId)
  })

  handle(Invoke.analysisCancel, (_e, songId: unknown) => {
    if (!isSongId(songId)) throw new Error('Invalid song id')
    return analysis.cancel(songId)
  })

  handle(Invoke.analysisGet, (_e, songId: unknown) => {
    if (!isSongId(songId)) throw new Error('Invalid song id')
    return analysis.get(songId)
  })

  // -- Sessions ----------------------------------------------------------------
  const sessionId = (id: unknown): string => {
    if (!isSongId(id)) throw new Error('Invalid session id') // same uuid format
    return id
  }
  handle(Invoke.sessionsSave, (_e, req: unknown) => {
    validateSave(req)
    if (!isSongId(req.songId) || !library.get(req.songId)) throw new Error('Song not found')
    return sessions.save(req)
  })
  handle(Invoke.sessionsList, (_e, songId: unknown) => {
    if (songId !== undefined && !isSongId(songId)) throw new Error('Invalid song id')
    return sessions.list(songId)
  })
  handle(Invoke.sessionsGet, (_e, id: unknown) => sessions.get(sessionId(id)))
  handle(Invoke.sessionsTake, (_e, id: unknown) => sessions.take(sessionId(id)))
  handle(Invoke.sessionsRemove, (_e, id: unknown) => sessions.remove(sessionId(id)))
  handle(Invoke.sessionsSaveRecording, (_e, id: unknown, rec: unknown) => sessions.saveRecording(sessionId(id), rec as RecordingUpload))
  handle(Invoke.sessionsRecordingStats, () => sessions.recordingStats())
  handle(Invoke.sessionsDeleteAllRecordings, () => sessions.deleteAllRecordings())

  // -- Speed / key variants ------------------------------------------------------
  handle(Invoke.variantPrepare, (_e, songId: unknown, speedPct: unknown, semitones: unknown) => {
    if (!isSongId(songId)) throw new Error('Invalid song id')
    VariantService.validate(speedPct, semitones)
    return variants.prepare(songId, speedPct, semitones as number)
  })
  handle(Invoke.variantCancel, () => variants.cancel())
}
