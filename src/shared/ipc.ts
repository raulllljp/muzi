/**
 * The complete contract between the UI (renderer) and the main process.
 *
 * Security model: the renderer has no Node.js or filesystem access. It can
 * only call the functions on `window.muzi` (built in preload), and each of
 * those maps to exactly one channel below. Anything not listed here cannot
 * be reached from the UI.
 */

export type ThemeMode = 'dark' | 'light' | 'system'
export type ResolvedTheme = 'dark' | 'light'

export interface AppInfo {
  version: string
  electron: string
  chrome: string
  node: string
  sqlite: string
  platform: string
  dataDir: string
}

export type EngineState = 'stopped' | 'starting' | 'ready' | 'crashed' | 'unavailable'

export interface EngineStatus {
  state: EngineState
  /** Human-readable reason, e.g. why the engine is unavailable. */
  detail?: string
  restarts: number
}

export interface EngineInfo {
  engineVersion: string
  python: string
  platform: string
}

export interface TaskProgress {
  taskId: string
  /** 0..1 */
  fraction: number
  stage: string
}

export interface TaskResult<T = unknown> {
  taskId: string
  ok: boolean
  cancelled?: boolean
  result?: T
  error?: string
}

/** Settings persisted in SQLite, with their value types. */
export interface SettingsMap {
  'appearance.theme': ThemeMode
}
export type SettingKey = keyof SettingsMap

export const SETTING_DEFAULTS: SettingsMap = {
  'appearance.theme': 'dark',
}

/** Request/response channels (renderer → main, via ipcRenderer.invoke). */
export const Invoke = {
  appInfo: 'app:info',
  settingsGet: 'settings:get',
  settingsSet: 'settings:set',
  themeApply: 'theme:apply',
  engineStatus: 'engine:status',
  engineInfo: 'engine:info',
  engineRestart: 'engine:restart',
  engineDemoTask: 'engine:demo-task',
  engineCancel: 'engine:cancel',
} as const

/** Event channels (main → renderer, via webContents.send). */
export const Events = {
  engineStatus: 'engine:status-changed',
  taskProgress: 'engine:task-progress',
  themeResolved: 'theme:resolved',
} as const

/** The API exposed to the renderer as `window.muzi`. */
export interface MuziApi {
  app: {
    info(): Promise<AppInfo>
  }
  settings: {
    get<K extends SettingKey>(key: K): Promise<SettingsMap[K]>
    set<K extends SettingKey>(key: K, value: SettingsMap[K]): Promise<void>
  }
  theme: {
    /** Persist the mode and update native window chrome. Returns the resolved theme. */
    apply(mode: ThemeMode): Promise<ResolvedTheme>
    onResolved(cb: (theme: ResolvedTheme) => void): () => void
  }
  engine: {
    status(): Promise<EngineStatus>
    info(): Promise<EngineInfo>
    restart(): Promise<EngineStatus>
    /** Diagnostic long-running task used to verify progress + cancellation. */
    runDemoTask(seconds: number): Promise<TaskResult<{ steps: number }>>
    cancel(taskId: string): Promise<boolean>
    onStatus(cb: (status: EngineStatus) => void): () => void
    onProgress(cb: (progress: TaskProgress) => void): () => void
  }
}
