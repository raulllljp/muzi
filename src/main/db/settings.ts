import type { DatabaseSync } from 'node:sqlite'
import { SETTING_DEFAULTS, type SettingKey, type SettingsMap } from '@shared/ipc'

/** Per-key validators. Every persisted setting must have one. */
const validators: { [K in SettingKey]: (v: unknown) => v is SettingsMap[K] } = {
  'appearance.theme': (v): v is SettingsMap['appearance.theme'] =>
    v === 'dark' || v === 'light' || v === 'system',
  'analysis.separator': (v): v is SettingsMap['analysis.separator'] => v === 'melband' || v === 'demucs',
  'studio.inputDeviceId': (v): v is string => typeof v === 'string' && v.length <= 256,
  'studio.outputDeviceId': (v): v is string => typeof v === 'string' && v.length <= 256,
  'studio.latencyMs': (v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= -1 && v <= 1000,
  'studio.latencyOutputLabel': (v): v is string => typeof v === 'string' && v.length <= 256,
  'studio.octaveFree': (v): v is boolean => typeof v === 'boolean',
  'studio.notation': (v): v is SettingsMap['studio.notation'] => v === 'western' || v === 'sargam',
  'studio.vocalsVolume': (v): v is number => typeof v === 'number' && v >= 0 && v <= 1,
  'studio.musicVolume': (v): v is number => typeof v === 'number' && v >= 0 && v <= 1,
}

export function isSettingKey(key: unknown): key is SettingKey {
  return typeof key === 'string' && Object.hasOwn(validators, key)
}

export class SettingsStore {
  constructor(private readonly db: DatabaseSync) {}

  get<K extends SettingKey>(key: K): SettingsMap[K] {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
      | { value: string }
      | undefined
    if (!row) return SETTING_DEFAULTS[key]
    try {
      const parsed: unknown = JSON.parse(row.value)
      return validators[key](parsed) ? parsed : SETTING_DEFAULTS[key]
    } catch {
      return SETTING_DEFAULTS[key]
    }
  }

  set<K extends SettingKey>(key: K, value: unknown): void {
    if (!validators[key](value)) {
      throw new Error(`Invalid value for setting "${key}"`)
    }
    this.db
      .prepare(
        `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(key, JSON.stringify(value), Date.now())
  }
}
