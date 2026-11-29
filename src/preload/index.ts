import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import { Events, Invoke, type MuziApi } from '@shared/ipc'

/** Subscribe to a main→renderer event; returns an unsubscribe function. */
function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_e: IpcRendererEvent, payload: T): void => cb(payload)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

// Only these functions are visible to the UI. ipcRenderer itself is never exposed.
const api: MuziApi = {
  app: {
    info: () => ipcRenderer.invoke(Invoke.appInfo),
    notices: () => ipcRenderer.invoke(Invoke.appNotices),
  },
  settings: {
    get: (key) => ipcRenderer.invoke(Invoke.settingsGet, key),
    set: (key, value) => ipcRenderer.invoke(Invoke.settingsSet, key, value),
  },
  theme: {
    apply: (mode) => ipcRenderer.invoke(Invoke.themeApply, mode),
    onResolved: (cb) => subscribe(Events.themeResolved, cb),
  },
  engine: {
    status: () => ipcRenderer.invoke(Invoke.engineStatus),
    info: () => ipcRenderer.invoke(Invoke.engineInfo),
    restart: () => ipcRenderer.invoke(Invoke.engineRestart),
    runDemoTask: (seconds) => ipcRenderer.invoke(Invoke.engineDemoTask, seconds),
    cancel: (taskId) => ipcRenderer.invoke(Invoke.engineCancel, taskId),
    onStatus: (cb) => subscribe(Events.engineStatus, cb),
    onProgress: (cb) => subscribe(Events.taskProgress, cb),
  },
  library: {
    list: () => ipcRenderer.invoke(Invoke.libraryList),
    importWithDialog: () => ipcRenderer.invoke(Invoke.libraryImportDialog),
    importPaths: (paths) => ipcRenderer.invoke(Invoke.libraryImportPaths, paths),
    remove: (songId) => ipcRenderer.invoke(Invoke.libraryRemove, songId),
    markPlayed: (songId) => ipcRenderer.invoke(Invoke.libraryMarkPlayed, songId),
    onImportProgress: (cb) => subscribe(Events.importProgress, cb),
    onChanged: (cb) => subscribe(Events.libraryChanged, () => cb()),
  },
  analysis: {
    start: (songId) => ipcRenderer.invoke(Invoke.analysisStart, songId),
    cancel: (songId) => ipcRenderer.invoke(Invoke.analysisCancel, songId),
    get: (songId) => ipcRenderer.invoke(Invoke.analysisGet, songId),
    onProgress: (cb) => subscribe(Events.analysisProgress, cb),
  },
  sessions: {
    save: (req) => ipcRenderer.invoke(Invoke.sessionsSave, req),
    list: (songId) => ipcRenderer.invoke(Invoke.sessionsList, songId),
    get: (id) => ipcRenderer.invoke(Invoke.sessionsGet, id),
    take: (id) => ipcRenderer.invoke(Invoke.sessionsTake, id),
    remove: (id) => ipcRenderer.invoke(Invoke.sessionsRemove, id),
    saveRecording: (id, rec) => ipcRenderer.invoke(Invoke.sessionsSaveRecording, id, rec),
    recordingStats: () => ipcRenderer.invoke(Invoke.sessionsRecordingStats),
    deleteAllRecordings: () => ipcRenderer.invoke(Invoke.sessionsDeleteAllRecordings),
  },
  variants: {
    prepare: (songId, speedPct, semitones) => ipcRenderer.invoke(Invoke.variantPrepare, songId, speedPct, semitones),
    cancel: () => ipcRenderer.invoke(Invoke.variantCancel),
    onProgress: (cb) => subscribe(Events.variantProgress, cb),
  },
  setup: {
    status: () => ipcRenderer.invoke(Invoke.setupStatus),
    start: (opts) => ipcRenderer.invoke(Invoke.setupStart, opts),
    cancel: () => ipcRenderer.invoke(Invoke.setupCancel),
    onStatus: (cb) => subscribe(Events.setupStatus, cb),
  },
  files: {
    // Since Electron 32, File.path is gone; webUtils is the supported way to
    // get the path of a dropped file. It only works for real dropped files.
    pathForFile: (file) => webUtils.getPathForFile(file),
  },
}

contextBridge.exposeInMainWorld('muzi', api)
