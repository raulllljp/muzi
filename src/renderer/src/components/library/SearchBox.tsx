import { useState } from 'react'
import { Search, X } from 'lucide-react'
import { BorderBeam } from '@/components/ui/border-beam-search'
import { useResolvedTheme } from '@/hooks/useResolvedTheme'

/**
 * Library search with the 21st.dev Border Beam: a beam travels along the box
 * while you search (focused or with text), and stays still otherwise.
 */
export function SearchBox({ value, onChange }: { value: string; onChange: (v: string) => void }): React.JSX.Element {
  const [focused, setFocused] = useState(false)
  const theme = useResolvedTheme()
  const searching = focused || value.length > 0

  return (
    <BorderBeam
      size="line"
      colorVariant="ocean"
      theme={theme}
      duration={3.1}
      borderRadius={10}
      active={searching}
      strength={searching ? 1 : 0}
      className="w-64"
      data-testid="library-search"
    >
      <label className="bg-card/60 relative flex h-8 w-64 items-center gap-2 rounded-[10px] border px-2.5 backdrop-blur-md">
        <Search className="text-muted-foreground size-3.5 shrink-0" aria-hidden />
        <span className="sr-only">Search songs</span>
        <input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && value) {
              e.stopPropagation()
              onChange('')
            }
          }}
          placeholder="Search title, artist, album"
          className="placeholder:text-muted-foreground w-full bg-transparent text-xs outline-none"
        />
        {value && (
          <button type="button" aria-label="Clear search" onClick={() => onChange('')} className="text-muted-foreground hover:text-foreground">
            <X className="size-3.5" />
          </button>
        )}
      </label>
    </BorderBeam>
  )
}
