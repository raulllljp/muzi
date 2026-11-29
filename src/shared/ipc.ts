/**
 * The complete contract between the UI (renderer) and the main process.
 *
 * Security model: the renderer has no Node.js or filesystem access. It can
 * only call the functions on `window.muzi` (built in preload), and each of
 * those maps to exactly one channel below. Anything not listed here cannot
 * be reached from the UI.
 */

import type { ScoreResult } from './scoring'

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

// ---------------------------------------------------------------------------
// Library
// ---------------------------------------------------------------------------

export const SUPPORTED_AUDIO_EXTENSIONS = ['mp3', 'wav', 'flac', 'm4a'] as const
export type AudioFormat = (typeof SUPPORTED_AUDIO_EXTENSIONS)[number]
export const MAX_IMPORT_BYTES = 300 * 1024 * 1024

export type AnalysisStatus = 'none' | 'queued' | 'running' | 'done' | 'failed'

export interface Song {
  id: string
  title: string
  artist: string | null
  album: string | null
  durationSec: number
  format: AudioFormat
  codec: string | null
  sampleRate: number | null
  channels: number | null
  fileSize: number
  originalName: string
  hasArtwork: boolean
  importedAt: number
  lastPlayedAt: number | null
  analysisStatus: AnalysisStatus
  analysisError: string | null
}

// ---------------------------------------------------------------------------
// Analysis
// ---------------------------------------------------------------------------

export type SeparatorChoice = 'melband' | 'demucs'

export interface TonicInfo {
  pitchClass: number // 0 = C … 11 = B
  name: string
  offsetCents: number
  confidence: number // 0..1
}

export interface AnalysisSummary {
  separator: SeparatorChoice
  separatorLabel: string
  pitchModel: string
  device: { device: string; name: string; vramGb: number | null }
  durationSec: number
  timings: { decodeSec: number; separationSec: number; pitchSec: number; totalSec: number }
  stats: {
    frames: number
    voicedSec: number
    voicedRatio: number
    unreliableSec: number
    rangeLowMidi: number | null
    rangeHighMidi: number | null
    meanConfidence: number | null
  }
  tonic: TonicInfo | null
  unreliableRegions: number
  createdAt: number
}

export interface AnalysisProgress {
  songId: string
  fraction: number
  stage: string
}

/** Contents of a song's pitch.json (reference contour, served via mediaUrl(id, 'pitch')). */
export interface PitchData {
  version: number
  hopSec: number
  frameCount: number
  /** MIDI note number with cents as fraction (60 = C4); null where nobody sings */
  midi: (number | null)[]
  confidence: number[]
  /** [startSec, endSec] stretches where the reference is unreliable */
  unreliable: [number, number][]
  tonic: TonicInfo | null
  stats: AnalysisSummary['stats']
}

export type ImportOutcome =
  | { status: 'imported'; fileName: string; song: Song }
  | { status: 'duplicate'; fileName: string; song: Song }
  | { status: 'failed'; fileName: string; reason: string }

export interface ImportProgress {
  index: number
  total: number
  fileName: string
  stage: 'checking' | 'copying' | 'reading tags' | 'done'
}

export type MediaKind = 'audio' | 'cover' | 'vocals' | 'instrumental' | 'pitch'

/** URL the renderer uses to load a song's files (served by main, library files only). */
export const mediaUrl = (songId: string, kind: MediaKind): string => `muzi-media://song/${songId}/${kind}`

/** URL of a stem rendered at another speed/key. */
export const variantUrl = (songId: string, key: string, stem: 'vocals' | 'instrumental'): string =>
  `muzi-media://song/${songId}/variant/${key}/${stem}`

// ---------------------------------------------------------------------------
// Speed / key variants
// ---------------------------------------------------------------------------

export const SPEED_STEPS = [70, 75, 80, 85, 90, 95, 100] as const
export const KEY_MIN = -6
export const KEY_MAX = 6

export const variantKey = (speedPct: number, semitones: number): string =>
  `s${speedPct}_k${semitones >= 0 ? '+' : ''}${semitones}`
export const VARIANT_KEY_RE = /^s(70|75|80|85|90|95|100)_k([+-][0-6])$/

export interface VariantProgress {
  songId: string
  key: string
  fraction: number
  stage: string
}

// ---------------------------------------------------------------------------
// Practice sessions
// ---------------------------------------------------------------------------

export interface SessionSettings {
  latencyMs: number
  octaveFree: boolean
  toleranceCents: number
  zeroCreditCents: number
  /** Practice speed (100 = original); absent in sessions saved before speed/key existed */
  speedPct?: number
  /** Key shift in semitones; the take's pitch is in the shifted key */
  semitones?: number
}

export interface SessionTake {
  hopSec: number
  /** Frame index of midi[0] on the song's 10 ms grid */
  startFrame: number
  /** The singer's raw pitch per frame (MIDI), null = silent */
  midi: (number | null)[]
  /** 1 where the frame was attempted (playing with the mic on) */
  attempted: (0 | 1)[]
}

export interface SessionSaveRequest {
  songId: string
  startedAt: number
  endedAt: number
  result: ScoreResult
  settings: SessionSettings
  take: SessionTake
}

export interface SessionSummary {
  id: string
  songId: string
  songTitle: string
  startedAt: number
  endedAt: number
  overall: number
  pitch: number
  timing: number
  coverage: number
  scoredSec: number
  hasRecording: boolean
}

export interface SessionDetail extends SessionSummary {
  result: ScoreResult
  settings: SessionSettings
  recording: RecordingInfo | null
}

/** A take's voice recording, laid out on the practice timeline (song time ÷ speed). */
export interface RecordingInfo {
  file: string
  format: 'opus' | 'wav'
  sampleRate: number
  /** Position of the first recorded sample on the practice timeline, in samples */
  startSample: number
  seconds: number
  bytes: number
}

export interface RecordingUpload {
  sampleRate: number
  startSample: number
  /** 16-bit mono PCM */
  pcm: ArrayBuffer
}

export const recordingUrl = (songId: string, sessionId: string): string => `muzi-media://song/${songId}/session/${sessionId}/voice`

/** Settings persisted in SQLite, with their value types. */
export interface SettingsMap {
  'appearance.theme': ThemeMode
  'analysis.separator': SeparatorChoice
  /** '' = system default device */
  'studio.inputDeviceId': string
  'studio.outputDeviceId': string
  /** Calibrated round-trip latency in ms; -1 = not calibrated */
  'studio.latencyMs': number
  /** Output device the latency was measured on (to warn when it changes) */
  'studio.latencyOutputLabel': string
  'studio.octaveFree': boolean
  'studio.notation': 'western' | 'sargam'
  'studio.vocalsVolume': number
  'studio.musicVolume': number
}
export type SettingKey = keyof SettingsMap

export const SETTING_DEFAULTS: SettingsMap = {
  'appearance.theme': 'dark',
  'analysis.separator': 'melband',
  'studio.inputDeviceId': '',
  'studio.outputDeviceId': '',
  'studio.latencyMs': -1,
  'studio.latencyOutputLabel': '',
  'studio.octaveFree': true,
  'studio.notation': 'western',
  'studio.vocalsVolume': 0.5,
  'studio.musicVolume': 0.9,
}

/**
 * "On pitch" zone in cents: full credit in scoring and green in the Studio.
 * Lenient by design (your decision, 2026-11-29): real singing is never exact.
 */
export const PITCH_TOLERANCE_CENTS = 40
/** Beyond this many cents a frame earns no pitch credit (credit fades linearly from the tolerance). */
export const PITCH_ZERO_CREDIT_CENTS = 120

// ── First-run setup (installed app only) ──────────────────────────────────

/** Which PyTorch build the engine runs on */
export type SetupFlavor = 'cu130' | 'cpu'

export interface SetupHardware {
  flavor: SetupFlavor
  gpuName: string | null
  driverVersion: string | null
  /** Plain-language reason for the choice */
  reason: string
}

export type ModelId = 'rmvpe' | 'demucs' | 'melband'

export interface SetupModelInfo {
  id: ModelId
  label: string
  bytes: number
  /** Optional models can be skipped (the Quality separator) */
  optional: boolean
  installed: boolean
}

export type SetupStepId = 'runtime' | 'models' | 'verify'

export interface SetupStatus {
  /** 'dev' = running from the repository (setup is done by hand) */
  mode: 'dev' | 'installed'
  /** True when the app can't analyse until setup runs */
  needed: boolean
  state: 'idle' | 'running' | 'failed' | 'done'
  hardware: SetupHardware | null
  installed: { flavor: SetupFlavor; completedAt: string } | null
  models: SetupModelInfo[]
  /** Approximate download size of the runtime for the detected hardware */
  runtimeBytes: number
  step: SetupStepId | null
  /** 0..1 over the whole setup */
  fraction: number
  detail: string | null
  error: string | null
  dataDir: string
}

export interface SetupStartOptions {
  /** Include the 0.9 GB Quality separator model */
  includeQuality: boolean
  /** Use the CPU build even on an NVIDIA PC */
  forceCpu?: boolean
}

/** Request/response channels (renderer → main, via ipcRenderer.invoke). */
export const Invoke = {
  appInfo: 'app:info',
  appNotices: 'app:notices',
  settingsGet: 'settings:get',
  settingsSet: 'settings:set',
  themeApply: 'theme:apply',
  engineStatus: 'engine:status',
  engineInfo: 'engine:info',
  engineRestart: 'engine:restart',
  engineDemoTask: 'engine:demo-task',
  engineCancel: 'engine:cancel',
  libraryList: 'library:list',
  libraryImportDialog: 'library:import-dialog',
  libraryImportPaths: 'library:import-paths',
  libraryRemove: 'library:remove',
  libraryMarkPlayed: 'library:mark-played',
  analysisStart: 'analysis:start',
  analysisCancel: 'analysis:cancel',
  analysisGet: 'analysis:get',
  sessionsSave: 'sessions:save',
  sessionsList: 'sessions:list',
  sessionsGet: 'sessions:get',
  sessionsTake: 'sessions:take',
  sessionsRemove: 'sessions:remove',
  sessionsSaveRecording: 'sessions:save-recording',
  sessionsRecordingStats: 'sessions:recording-stats',
  sessionsDeleteAllRecordings: 'sessions:delete-all-recordings',
  variantPrepare: 'variant:prepare',
  variantCancel: 'variant:cancel',
  setupStatus: 'setup:status',
  setupStart: 'setup:start',
  setupCancel: 'setup:cancel',
} as const

/** Event channels (main → renderer, via webContents.send). */
export const Events = {
  engineStatus: 'engine:status-changed',
  taskProgress: 'engine:task-progress',
  themeResolved: 'theme:resolved',
  importProgress: 'library:import-progress',
  libraryChanged: 'library:changed',
  analysisProgress: 'analysis:progress',
  variantProgress: 'variant:progress',
  setupStatus: 'setup:status-changed',
} as const

/** The API exposed to the renderer as `window.muzi`. */
export interface MuziApi {
  app: {
    info(): Promise<AppInfo>
    /** Licence + third-party notices text (THIRD_PARTY_NOTICES.md) */
    notices(): Promise<string>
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
  library: {
    list(): Promise<Song[]>
    /** Opens the native file picker and imports the chosen files. Empty if cancelled. */
    importWithDialog(): Promise<ImportOutcome[]>
    /** Imports files dropped onto the window (paths from `files.pathForFile`). */
    importPaths(paths: string[]): Promise<ImportOutcome[]>
    remove(songId: string): Promise<void>
    markPlayed(songId: string): Promise<void>
    onImportProgress(cb: (p: ImportProgress) => void): () => void
    onChanged(cb: () => void): () => void
  }
  analysis: {
    /** Queues the song for analysis with the separator chosen in settings. */
    start(songId: string): Promise<void>
    cancel(songId: string): Promise<void>
    get(songId: string): Promise<AnalysisSummary | null>
    onProgress(cb: (p: AnalysisProgress) => void): () => void
  }
  sessions: {
    save(req: SessionSaveRequest): Promise<SessionSummary>
    /** Newest first; all songs when songId is omitted */
    list(songId?: string): Promise<SessionSummary[]>
    get(id: string): Promise<SessionDetail | null>
    take(id: string): Promise<SessionTake | null>
    remove(id: string): Promise<void>
    /** Attaches the take's voice recording (stored locally, compressed to Opus). */
    saveRecording(id: string, rec: RecordingUpload): Promise<RecordingInfo>
    recordingStats(): Promise<{ count: number; bytes: number }>
    /** Deletes every voice recording; scores and pitch lines are kept. Returns how many. */
    deleteAllRecordings(): Promise<number>
  }
  variants: {
    /**
     * Ensures stems exist at this speed/key (renders once, ~30–40 s, then cached).
     * Resolves with the variant key, or null if it was cancelled.
     */
    prepare(songId: string, speedPct: number, semitones: number): Promise<string | null>
    cancel(): Promise<void>
    onProgress(cb: (p: VariantProgress) => void): () => void
  }
  setup: {
    status(): Promise<SetupStatus>
    /** Runs (or repairs) first-run setup; resolves when it finishes or fails */
    start(opts: SetupStartOptions): Promise<SetupStatus>
    cancel(): Promise<void>
    onStatus(cb: (s: SetupStatus) => void): () => void
  }
  files: {
    /** Absolute path of a File from a drag-and-drop event ('' if it has none). */
    pathForFile(file: File): string
  }
}
