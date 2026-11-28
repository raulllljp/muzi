/* Border Beam (21st.dev "animated search" pick) — re-exports the `border-beam`
   package by Jakub Antalik (MIT, https://libraries.dev/beam), pinned to 1.4.1.
   Vetted before install: no dependencies, no install scripts, no network
   access or eval in its code; handles prefers-reduced-motion itself. */

import { BorderBeam } from 'border-beam'
import type { BorderBeamColorVariant, BorderBeamProps, BorderBeamSize, BorderBeamTheme } from 'border-beam'

export type { BorderBeamColorVariant, BorderBeamProps, BorderBeamSize, BorderBeamTheme }
export { BorderBeam }
export default BorderBeam
