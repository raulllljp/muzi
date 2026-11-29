/**
 * Microphone check: the user sings a steady "aaa" for a few seconds; we measure
 * how loud the voice arrives, how often a clear pitch is found and how steady
 * it is, and turn that into plain advice.
 */

export interface MicCheckFrame {
  rms: number
  f0: number
  clarity: number
}

export type MicVerdict = 'good' | 'quiet' | 'very-quiet' | 'loud' | 'unclear' | 'silent'

export interface MicCheckResult {
  verdict: MicVerdict
  /** Median level of the sung frames, dBFS */
  levelDb: number
  /** Share of sung frames with a clear pitch */
  pitchedShare: number
  /** Median absolute deviation of the sung pitch, cents (steadiness) */
  wobbleCents: number
  /** Background level while not singing, dBFS */
  noiseDb: number
  advice: string[]
}

const CLARITY_MIN = 0.65
const db = (rms: number): number => 20 * Math.log10(Math.max(rms, 1e-6))
const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b)
  return s.length ? s[s.length >> 1]! : 0
}

export function analyseMicCheck(frames: MicCheckFrame[]): MicCheckResult {
  const levels = frames.map((f) => f.rms).sort((a, b) => a - b)
  const noise = levels[Math.floor(levels.length * 0.1)] ?? 0
  // Singing louder than -40 dBFS always counts, even if the singer never paused
  // (then the quietest frames are the voice itself, not the room).
  const gate = Math.max(0.001, Math.min(noise * 4, 0.01))
  const sung = frames.filter((f) => f.rms >= gate)
  const noiseDb = Math.round(db(noise))

  if (sung.length < 100) {
    return {
      verdict: 'silent', levelDb: Math.round(db(median(levels))), pitchedShare: 0, wobbleCents: 0, noiseDb,
      advice: [
        'Muzi barely heard you. Check that the right microphone is selected above.',
        'In Windows: Settings › System › Sound › Input. Speak and watch the level bar move.',
        'If the bar barely moves, raise the input volume there to 80–100%.',
      ],
    }
  }

  const levelDb = Math.round(db(median(sung.map((f) => f.rms))))
  const pitched = sung.filter((f) => f.f0 > 0 && f.clarity >= CLARITY_MIN)
  const pitchedShare = pitched.length / sung.length
  const midi = pitched.map((f) => 69 + 12 * Math.log2(f.f0 / 440))
  const mid = median(midi)
  const wobbleCents = Math.round(median(midi.map((m) => Math.abs(m - mid) * 100)))

  const advice: string[] = []
  let verdict: MicVerdict = 'good'
  if (levelDb < -45) {
    verdict = 'very-quiet'
    advice.push(`Your voice arrives very quietly (${levelDb} dB). Raise the mic's input volume in Windows (Settings › System › Sound › Input) to 80–100%, or move to 10–20 cm from the mic.`)
  } else if (levelDb < -35) {
    verdict = 'quiet'
    advice.push(`Your voice is a little quiet (${levelDb} dB). Raising the Windows input volume a bit, or singing slightly closer, will make tracking steadier.`)
  } else if (levelDb > -6) {
    verdict = 'loud'
    advice.push(`Your voice is very loud (${levelDb} dB) and may distort. Lower the Windows input volume or move back a little.`)
  }
  if (pitchedShare < 0.6) {
    if (verdict === 'good') verdict = 'unclear'
    advice.push(
      `A clear pitch was found only ${Math.round(pitchedShare * 100)}% of the time.` +
        (noiseDb > -50 ? ` There's background noise (${noiseDb} dB): a fan, AC or open window can mask the voice.` : '') +
        ' Sing an open, steady "aaa" rather than a breathy or whispered sound.',
    )
  }
  if (!advice.length) advice.push(`Your microphone is set up well: level ${levelDb} dB, clear pitch ${Math.round(pitchedShare * 100)}% of the time.`)
  return { verdict, levelDb, pitchedShare, wobbleCents, noiseDb, advice }
}
