import { Home } from 'lucide-react'
import { PlaceholderScreen } from '@/components/PlaceholderScreen'

export function HomeScreen(): React.JSX.Element {
  return (
    <PlaceholderScreen icon={Home} title="Welcome to Muzi" phase="Phase 6">
      Recent songs, your latest Melody Match score and a quick-start button will live here.
    </PlaceholderScreen>
  )
}
