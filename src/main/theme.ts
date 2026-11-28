import { nativeTheme, type BrowserWindow } from 'electron'
import type { ResolvedTheme, ThemeMode } from '@shared/ipc'

/** Native colours that must match the CSS tokens in globals.css (--background, --foreground). */
const NATIVE = {
  dark: { background: '#0e0f1f', symbols: '#e9e8f4' },
  light: { background: '#f6f5fb', symbols: '#262446' },
} as const

export const TITLEBAR_HEIGHT = 40

export function resolveTheme(): ResolvedTheme {
  return nativeTheme.shouldUseDarkColors ? 'dark' : 'light'
}

export function titleBarOverlayFor(theme: ResolvedTheme): Electron.TitleBarOverlay {
  return { color: NATIVE[theme].background, symbolColor: NATIVE[theme].symbols, height: TITLEBAR_HEIGHT }
}

export function backgroundFor(theme: ResolvedTheme): string {
  return NATIVE[theme].background
}

/** Sets the app-wide theme source and repaints native window chrome. */
export function applyTheme(mode: ThemeMode, win: BrowserWindow | null): ResolvedTheme {
  nativeTheme.themeSource = mode
  const resolved = resolveTheme()
  if (win && !win.isDestroyed()) {
    win.setBackgroundColor(backgroundFor(resolved))
    if (process.platform === 'win32') win.setTitleBarOverlay(titleBarOverlayFor(resolved))
  }
  return resolved
}
