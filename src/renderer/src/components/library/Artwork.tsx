import { useState } from 'react'
import { Music2 } from 'lucide-react'
import { mediaUrl, type Song } from '@shared/ipc'
import { cn } from '@/lib/utils'

/** Album art, or a generated gradient tile when the file has none. */
export function Artwork({ song, className }: { song: Song; className?: string }): React.JSX.Element {
  const [failed, setFailed] = useState(false)
  if (song.hasArtwork && !failed) {
    return (
      <img
        src={mediaUrl(song.id, 'cover')}
        alt=""
        draggable={false}
        onError={() => setFailed(true)}
        className={cn('aspect-square shrink-0 rounded-md object-cover', className)}
      />
    )
  }
  // Stable hue per song so fallback tiles are distinguishable
  const hue = [...song.id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7)
  return (
    <div
      aria-hidden
      className={cn('flex aspect-square shrink-0 items-center justify-center rounded-md', className)}
      style={{
        background: `linear-gradient(135deg, oklch(0.55 0.17 ${hue}), oklch(0.35 0.12 ${(hue + 60) % 360}))`,
      }}
    >
      <Music2 className="size-[38%] text-white/80" strokeWidth={1.5} />
    </div>
  )
}
