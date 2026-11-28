import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Upload } from 'lucide-react'
import { libraryStore } from '@/state/libraryStore'

/**
 * Window-wide drag-and-drop import (INTERIM visuals; a 21st.dev file-drop
 * component is a candidate for the visual pass). Disabled in the Studio.
 */
export function DropImport({ enabled, onImported }: { enabled: boolean; onImported: () => void }): React.JSX.Element {
  const [over, setOver] = useState(false)
  const depth = useRef(0)

  useEffect(() => {
    const hasFiles = (e: DragEvent): boolean => !!e.dataTransfer?.types.includes('Files')

    const onEnter = (e: DragEvent): void => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth.current++
      if (enabled) setOver(true)
    }
    const onOver = (e: DragEvent): void => {
      if (!hasFiles(e)) return
      e.preventDefault() // required for drop to fire; also stops Chromium opening the file
      if (e.dataTransfer) e.dataTransfer.dropEffect = enabled ? 'copy' : 'none'
    }
    const onLeave = (e: DragEvent): void => {
      if (!hasFiles(e)) return
      depth.current = Math.max(0, depth.current - 1)
      if (depth.current === 0) setOver(false)
    }
    const onDrop = (e: DragEvent): void => {
      e.preventDefault()
      depth.current = 0
      setOver(false)
      if (!enabled || !e.dataTransfer) return
      const paths = [...e.dataTransfer.files].map((f) => window.muzi.files.pathForFile(f)).filter(Boolean)
      if (paths.length) {
        onImported()
        void libraryStore.importPaths(paths)
      }
    }

    window.addEventListener('dragenter', onEnter)
    window.addEventListener('dragover', onOver)
    window.addEventListener('dragleave', onLeave)
    window.addEventListener('drop', onDrop)
    return () => {
      window.removeEventListener('dragenter', onEnter)
      window.removeEventListener('dragover', onOver)
      window.removeEventListener('dragleave', onLeave)
      window.removeEventListener('drop', onDrop)
    }
  }, [enabled, onImported])

  return (
    <AnimatePresence>
      {over && (
        <motion.div
          className="bg-background/70 pointer-events-none fixed inset-0 z-40 flex items-center justify-center p-6 backdrop-blur-md"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
        >
          <motion.div
            className="border-primary/60 flex size-full flex-col items-center justify-center gap-3 rounded-3xl border-2 border-dashed"
            initial={{ scale: 0.98 }}
            animate={{ scale: 1 }}
          >
            <Upload className="text-primary size-10" strokeWidth={1.5} />
            <p className="text-lg font-semibold">Drop to add to your library</p>
            <p className="text-muted-foreground text-sm">MP3, WAV, FLAC or M4A</p>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
