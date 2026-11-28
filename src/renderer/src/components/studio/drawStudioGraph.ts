import { PITCH_TOLERANCE_CENTS, type PitchData } from '@shared/ipc'
import { foldToReference } from '@/audio/studio/timeline'
import { midiToName, midiToSargam } from '@/lib/notes'

export const PAST_SEC = 3
export const FUTURE_SEC = 6
const LABEL_W = 46

export interface GraphColors {
  fg: string
  muted: string
  ref: string
  user: string
  on: string
  sharp: string
  flat: string
  card: string
}

export interface GraphInput {
  width: number
  height: number
  heardTime: number
  pitch: PitchData
  ref: Float32Array
  user: Float32Array
  hopSec: number
  lo: number
  hi: number
  notation: 'western' | 'sargam'
  octaveFree: boolean
  /** live values at the playhead */
  liveUser: number
  liveRef: number
  loop: { start: number; end: number } | null
  colors: GraphColors
}

/**
 * Draws one frame of the Studio's scrolling pitch graph.
 * x: time (playhead fixed at PAST/(PAST+FUTURE) of the width)
 * y: pitch in semitones (MIDI), range [lo, hi]
 */
export function drawStudioGraph(g: CanvasRenderingContext2D, p: GraphInput): void {
  const { width: w, height: h, heardTime, hopSec, lo, hi, colors: c } = p
  const plotW = w - LABEL_W
  const pxPerSec = plotW / (PAST_SEC + FUTURE_SEC)
  const playX = LABEL_W + PAST_SEC * pxPerSec
  const x = (t: number): number => playX + (t - heardTime) * pxPerSec
  const pxPerSemi = (h - 16) / (hi - lo)
  const y = (m: number): number => h - 8 - (m - lo) * pxPerSemi
  const tonicPc = p.pitch.tonic?.pitchClass ?? 0
  const t0 = heardTime - PAST_SEC
  const t1 = heardTime + FUTURE_SEC

  g.clearRect(0, 0, w, h)

  // Loop region
  if (p.loop) {
    g.fillStyle = c.ref
    g.globalAlpha = 0.06
    g.fillRect(Math.max(LABEL_W, x(p.loop.start)), 0, Math.max(0, Math.min(w, x(p.loop.end)) - Math.max(LABEL_W, x(p.loop.start))), h)
    g.globalAlpha = 1
  }

  // Unreliable stretches of the reference
  g.fillStyle = c.sharp
  g.globalAlpha = 0.09
  for (const [a, b] of p.pitch.unreliable) {
    if (b < t0 || a > t1) continue
    g.fillRect(Math.max(LABEL_W, x(a)), 0, x(b) - Math.max(LABEL_W, x(a)), h)
  }
  g.globalAlpha = 1

  // Note lanes, piano-roll style: faint band on each "black key", line on the anchor note
  const isAnchor = (m: number): boolean => (((m - (p.notation === 'sargam' ? tonicPc : 0)) % 12) + 12) % 12 === 0
  g.font = '11px "Geist Mono Variable", monospace'
  g.textBaseline = 'middle'
  let lastLabelY = Infinity
  for (let m = Math.floor(lo); m <= Math.ceil(hi); m++) {
    const yy = y(m)
    if (yy < -10 || yy > h + 10) continue
    const black = [1, 3, 6, 8, 10].includes(((m % 12) + 12) % 12)
    if (black) {
      g.fillStyle = c.muted
      g.globalAlpha = 0.05
      g.fillRect(LABEL_W, yy - pxPerSemi / 2, plotW, pxPerSemi)
    }
    g.fillStyle = c.muted
    g.globalAlpha = isAnchor(m) ? 0.35 : 0.1
    g.fillRect(LABEL_W, Math.round(yy), plotW, 1)
    g.globalAlpha = 1
    if (Math.abs(lastLabelY - yy) >= 12 && (!black || pxPerSemi >= 16)) {
      lastLabelY = yy
      g.fillStyle = isAnchor(m) ? c.fg : c.muted
      g.fillText(p.notation === 'sargam' ? midiToSargam(m, tonicPc) : midiToName(m), 6, yy)
    }
  }

  // Reference contour: wide translucent band = tolerance, thin bright line on top
  const i0 = Math.max(0, Math.floor(t0 / hopSec))
  const i1 = Math.min(p.ref.length - 1, Math.ceil(t1 / hopSec))
  const tracePath = (arr: Float32Array, from: number, to: number): void => {
    g.beginPath()
    let pen = false
    for (let i = from; i <= to; i++) {
      const m = arr[i]!
      if (!Number.isFinite(m)) {
        pen = false
        continue
      }
      const px = x(i * hopSec)
      if (pen) g.lineTo(px, y(m))
      else g.moveTo(px, y(m))
      pen = true
    }
  }
  g.lineJoin = 'round'
  g.lineCap = 'round'
  tracePath(p.ref, i0, i1)
  g.strokeStyle = c.ref
  g.globalAlpha = 0.16
  g.lineWidth = Math.max(4, ((2 * PITCH_TOLERANCE_CENTS) / 100) * pxPerSemi)
  g.stroke()
  g.globalAlpha = 1
  g.lineWidth = 2.5
  g.stroke()

  // User contour (past only), coloured by accuracy against the reference
  const iPlay = Math.min(p.user.length - 1, Math.round(heardTime / hopSec))
  let prev: { x: number; y: number; on: boolean } | null = null
  let gap = 0
  const MAX_BRIDGE = 4 // join across up to 40 ms of missed frames
  g.lineWidth = 3
  for (let i = i0; i <= iPlay; i++) {
    let m = p.user[i]!
    if (!Number.isFinite(m)) {
      if (++gap > MAX_BRIDGE) prev = null
      continue
    }
    if (prev && gap > 0 && Math.abs(m - (p.user[i - gap - 1] ?? m)) > 1.5) prev = null // don't bridge a jump
    gap = 0
    const r = p.ref[i]!
    if (Number.isFinite(r) && p.octaveFree) m = foldToReference(m, r).midi
    const on = Number.isFinite(r) && Math.abs((m - r) * 100) <= PITCH_TOLERANCE_CENTS
    const pt = { x: x(i * hopSec), y: y(m), on }
    if (prev) {
      g.strokeStyle = on && prev.on ? c.on : c.user
      g.beginPath()
      g.moveTo(prev.x, prev.y)
      g.lineTo(pt.x, pt.y)
      g.stroke()
    }
    prev = pt
  }

  // Playhead
  g.fillStyle = c.fg
  g.globalAlpha = 0.5
  g.fillRect(Math.round(playX), 0, 1.5, h)
  g.globalAlpha = 1

  // Target ring and live voice dot at the playhead
  if (Number.isFinite(p.liveRef)) {
    g.strokeStyle = c.ref
    g.lineWidth = 2
    g.beginPath()
    g.arc(playX, y(p.liveRef), 9, 0, Math.PI * 2)
    g.stroke()
  }
  if (Number.isFinite(p.liveUser)) {
    const yy = y(p.liveUser)
    const on = Number.isFinite(p.liveRef) && Math.abs((p.liveUser - p.liveRef) * 100) <= PITCH_TOLERANCE_CENTS
    const col = !Number.isFinite(p.liveRef) ? c.user : on ? c.on : p.liveUser < p.liveRef ? c.flat : c.sharp
    if (yy < 6 || yy > h - 6) {
      // Off-screen: arrow at the edge pointing to where the voice is
      const up = yy < 6
      const ay = up ? 8 : h - 8
      g.fillStyle = col
      g.beginPath()
      g.moveTo(playX, ay + (up ? -6 : 6))
      g.lineTo(playX - 7, ay + (up ? 6 : -6))
      g.lineTo(playX + 7, ay + (up ? 6 : -6))
      g.closePath()
      g.fill()
    } else {
      g.fillStyle = col
      g.shadowColor = col
      g.shadowBlur = 14
      g.beginPath()
      g.arc(playX, yy, 6.5, 0, Math.PI * 2)
      g.fill()
      g.shadowBlur = 0
    }
  }
}
