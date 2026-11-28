import { describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { migrate, openDatabase } from './database'
import { migrations } from './migrations'
import { SettingsStore } from './settings'

describe('migrations', () => {
  it('brings a new database to the latest version', () => {
    const db = openDatabase('', ':memory:')
    const { user_version } = db.prepare('PRAGMA user_version').get() as { user_version: number }
    expect(user_version).toBe(migrations.at(-1)!.version)
  })

  it('is idempotent', () => {
    const db = new DatabaseSync(':memory:')
    migrate(db)
    expect(() => migrate(db)).not.toThrow()
  })
})

describe('SettingsStore', () => {
  const store = (): SettingsStore => new SettingsStore(openDatabase('', ':memory:'))

  it('returns the default when unset', () => {
    expect(store().get('appearance.theme')).toBe('dark')
  })

  it('persists a valid value', () => {
    const s = store()
    s.set('appearance.theme', 'light')
    expect(s.get('appearance.theme')).toBe('light')
    s.set('appearance.theme', 'system')
    expect(s.get('appearance.theme')).toBe('system')
  })

  it('rejects invalid values', () => {
    expect(() => store().set('appearance.theme', 'purple')).toThrow(/Invalid value/)
  })
})
