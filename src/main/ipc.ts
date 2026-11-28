import { app, ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { randomUUID } from 'node:crypto'
import {
  Events,
  Invoke,
  type AppInfo,
  type EngineInfo,
  type TaskResult,
  type ThemeMode,
} from '@shared/ipc'
import type { SettingsStore } from './db/settings'
import { isSettingKey } from './db/settings'
import { CANCELLED_CODE, EngineError, type EngineClient } from './engine/engineClient'
import { assertTrustedSender } from './security'
import { applyTheme } from './theme'

interface Deps {
  getWindow: () => BrowserWindow | null
  settings: SettingsStore
  engine: EngineClient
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

export function registerIpc({ getWindow, settings, engine, sqlite }: Deps): void {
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
}
