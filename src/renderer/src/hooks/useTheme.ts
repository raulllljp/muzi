import { useCallback, useEffect, useState } from 'react'
import type { ResolvedTheme, ThemeMode } from '@shared/ipc'

function paint(theme: ResolvedTheme): void {
  document.documentElement.classList.toggle('light', theme === 'light')
}

function systemTheme(): ResolvedTheme {
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
}

/** Loads the saved theme mode, keeps <html> in sync, and persists changes. */
export function useTheme(): { mode: ThemeMode; resolved: ResolvedTheme; setMode: (m: ThemeMode) => void } {
  const [mode, setModeState] = useState<ThemeMode>('dark')
  const [resolved, setResolved] = useState<ResolvedTheme>('dark')

  useEffect(() => {
    void window.muzi.settings.get('appearance.theme').then((m) => {
      setModeState(m)
      const r = m === 'system' ? systemTheme() : m
      setResolved(r)
      paint(r)
    })
    return window.muzi.theme.onResolved((r) => {
      setResolved(r)
      paint(r)
    })
  }, [])

  const setMode = useCallback((m: ThemeMode) => {
    setModeState(m)
    void window.muzi.theme.apply(m).then((r) => {
      setResolved(r)
      paint(r)
    })
  }, [])

  return { mode, resolved, setMode }
}
