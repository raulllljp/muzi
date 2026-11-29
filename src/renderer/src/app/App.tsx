import { useCallback, useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { SCREENS, type ScreenId } from './screens'
import { TitleBar } from '@/components/shell/TitleBar'
import { Dock } from '@/components/shell/Dock'
import { AuroraBackground } from '@/components/shell/AuroraBackground'
import { DropImport } from '@/components/shell/DropImport'
import { HomeScreen } from '@/screens/HomeScreen'
import { LibraryScreen } from '@/screens/LibraryScreen'
import { ProgressScreen } from '@/screens/ProgressScreen'
import { ReportScreen } from '@/screens/ReportScreen'
import { StudioScreen } from '@/screens/StudioScreen'
import { navigation } from '@/state/navigation'
import { SettingsScreen } from '@/screens/SettingsScreen'
import { useTheme } from '@/hooks/useTheme'
import { useSetupStatus } from '@/hooks/useSetupStatus'
import { SetupScreen } from '@/screens/SetupScreen'

export function App(): React.JSX.Element {
  const [screen, setScreen] = useState<ScreenId>('home')
  const lastNonStudio = useRef<ScreenId>('home')
  const theme = useTheme()
  const setup = useSetupStatus()
  // A fresh install shows only the setup screen until the engine is downloaded.
  const inSetup = !!setup && (setup.needed || (setup.state === 'running' && !setup.installed))
  const inStudio = screen === 'studio'

  const navigate = useCallback((id: ScreenId) => {
    setScreen((prev) => {
      if (prev !== 'studio') lastNonStudio.current = prev
      return id
    })
  }, [])

  useEffect(() => navigation.onGo(navigate), [navigate])

  // Keyboard: Ctrl+1..5 switches screens, Esc leaves the Studio.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.ctrlKey && !e.altKey && !e.shiftKey) {
        const target = SCREENS.find((s) => s.shortcut === e.key)
        if (target) {
          e.preventDefault()
          navigate(target.id)
        }
      } else if (e.key === 'Escape' && screen === 'studio') {
        navigate(lastNonStudio.current)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [navigate, screen])

  const title = SCREENS.find((s) => s.id === screen)?.label ?? (screen === 'report' ? 'Report' : '')
  const goToLibrary = useCallback(() => navigate('library'), [navigate])

  if (inSetup) {
    return (
      <div className="relative flex h-full flex-col">
        <AuroraBackground calm={false} />
        <TitleBar title="Setup" />
        <main className="relative min-h-0 flex-1">
          <SetupScreen status={setup} />
        </main>
      </div>
    )
  }

  return (
    <div className="relative flex h-full flex-col">
      <AuroraBackground calm={inStudio} />
      <TitleBar title={title} />
      <DropImport enabled={!inStudio} onImported={goToLibrary} />

      <main className="relative min-h-0 flex-1">
        <AnimatePresence mode="wait">
          <motion.div
            key={screen}
            className="absolute inset-0"
            initial={{ opacity: 0, y: 10, filter: 'blur(6px)' }}
            animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
            exit={{ opacity: 0, y: -6, filter: 'blur(4px)' }}
            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
          >
            {screen === 'home' && <HomeScreen />}
            {screen === 'library' && <LibraryScreen />}
            {screen === 'studio' && <StudioScreen onExit={() => navigate(lastNonStudio.current)} />}
            {screen === 'progress' && <ProgressScreen />}
            {screen === 'report' && <ReportScreen />}
            {screen === 'settings' && <SettingsScreen mode={theme.mode} setMode={theme.setMode} />}
          </motion.div>
        </AnimatePresence>
      </main>

      <AnimatePresence>
        {!inStudio && (
          <motion.div
            className="pointer-events-none absolute inset-x-0 bottom-1 z-20 flex justify-center"
            initial={{ y: 90, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 90, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 320, damping: 30 }}
          >
            <Dock current={screen} onNavigate={navigate} />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
