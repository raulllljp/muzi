import { Home, TrendingUp } from 'lucide-react'
import { PlaceholderScreen } from '@/components/PlaceholderScreen'

export function HomeScreen(): React.JSX.Element {
  return (
    <PlaceholderScreen icon={Home} title="Welcome to Muzi" phase="Phase 6">
      Recent songs, your latest Melody Match score and a quick-start button will live here once sessions are scored.
    </PlaceholderScreen>
  )
}

export function ProgressScreen(): React.JSX.Element {
  return (
    <PlaceholderScreen icon={TrendingUp} title="Progress" phase="Phase 5 / 7">
      Session reports, score trends over time and side-by-side comparison of attempts at the same song.
    </PlaceholderScreen>
  )
}
