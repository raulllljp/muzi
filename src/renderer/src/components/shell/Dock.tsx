import { useMemo } from 'react'
import { MagneticDock, type DockItem } from '@/components/ui/magnetic-dock'
import { SCREENS, type ScreenId } from '@/app/screens'

/** Muzi's main navigation: the 21st.dev Magnetic Dock, wired to the app's screens. */
export function Dock({ current, onNavigate }: { current: ScreenId; onNavigate: (id: ScreenId) => void }): React.JSX.Element {
  const items = useMemo<DockItem[]>(
    () =>
      SCREENS.map((s) => {
        const Icon = s.icon
        return { id: s.id, label: s.label, hint: `Ctrl+${s.shortcut}`, icon: <Icon strokeWidth={1.8} /> }
      }),
    [],
  )
  return (
    <nav aria-label="Main navigation" className="pointer-events-none w-full">
      <MagneticDock items={items} activeId={current} onSelect={(id) => onNavigate(id as ScreenId)} maxScale={1.45} lift={14} magnetRadius={70} />
    </nav>
  )
}
