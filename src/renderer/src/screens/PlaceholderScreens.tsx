import { ArrowLeft, Home, Library, Mic, TrendingUp } from 'lucide-react'
import { PlaceholderScreen } from '@/components/PlaceholderScreen'

export function HomeScreen(): React.JSX.Element {
  return (
    <PlaceholderScreen icon={Home} title="Welcome to Muzi" phase="Phase 2 / 6">
      Recent songs, your latest Melody Match score and a quick-start button will live here once songs can be
      imported and sessions scored.
    </PlaceholderScreen>
  )
}

export function LibraryScreen(): React.JSX.Element {
  return (
    <PlaceholderScreen icon={Library} title="Library" phase="Phase 2">
      Import songs with the file picker or drag-and-drop, see artwork and metadata, and follow each song's
      vocal separation and pitch analysis here.
    </PlaceholderScreen>
  )
}

export function StudioScreen({ onExit }: { onExit: () => void }): React.JSX.Element {
  return (
    <div className="relative h-full">
      <button
        type="button"
        onClick={onExit}
        className="text-muted-foreground hover:text-foreground hover:bg-secondary absolute left-6 top-4 z-10 flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs"
      >
        <ArrowLeft className="size-3.5" /> Leave Studio <kbd className="ml-1 font-mono opacity-60">Esc</kbd>
      </button>
      <PlaceholderScreen icon={Mic} title="Singing Studio" phase="Phase 4">
        The scrolling pitch graph goes here: the original singer's contour in{' '}
        <span className="text-ref-line font-medium">cyan</span>, your live voice in{' '}
        <span className="text-user-line font-medium">amber</span>. The dock hides so the graph gets the full width.
      </PlaceholderScreen>
    </div>
  )
}

export function ProgressScreen(): React.JSX.Element {
  return (
    <PlaceholderScreen icon={TrendingUp} title="Progress" phase="Phase 5 / 7">
      Session reports, score trends over time and side-by-side comparison of attempts at the same song.
    </PlaceholderScreen>
  )
}
