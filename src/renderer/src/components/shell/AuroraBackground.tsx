import { AuroraBackground as Aurora } from '@/components/ui/aurora-background'

/**
 * App-wide ambient background (21st.dev Aurora Background, adapted).
 * `calm` (the Studio) pauses and dims it so the pitch graph gets all the rendering time.
 */
export function AuroraBackground({ calm = false }: { calm?: boolean }): React.JSX.Element {
  return (
    <>
      <Aurora paused={calm} />
      {/* Fine grain keeps large gradients from banding */}
      <div aria-hidden className="pointer-events-none absolute inset-0 opacity-[0.035] [background-image:radial-gradient(oklch(1_0_0)_0.5px,transparent_0.5px)] [background-size:3px_3px]" />
    </>
  )
}
