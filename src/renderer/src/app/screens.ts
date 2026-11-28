import { Home, Library, Mic, TrendingUp, Settings, type LucideIcon } from 'lucide-react'

/** 'report' is reached from the Studio or Progress, not from the dock. */
export type ScreenId = 'home' | 'library' | 'studio' | 'progress' | 'settings' | 'report'

export interface ScreenDef {
  id: ScreenId
  label: string
  icon: LucideIcon
  /** Ctrl + this key opens the screen. */
  shortcut: string
}

/** Dock order. The Studio hides the dock while open. */
export const SCREENS: ScreenDef[] = [
  { id: 'home', label: 'Home', icon: Home, shortcut: '1' },
  { id: 'library', label: 'Library', icon: Library, shortcut: '2' },
  { id: 'studio', label: 'Studio', icon: Mic, shortcut: '3' },
  { id: 'progress', label: 'Progress', icon: TrendingUp, shortcut: '4' },
  { id: 'settings', label: 'Settings', icon: Settings, shortcut: '5' },
]
