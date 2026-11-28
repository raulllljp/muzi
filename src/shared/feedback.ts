import type { PhraseScore, ScoreResult } from './scoring'

export interface FeedbackItem {
  kind: 'praise' | 'tip' | 'info'
  text: string
}

export interface Feedback {
  grade: string
  headline: string
  items: FeedbackItem[]
  /** Weakest phrases worth looping, worst first */
  practise: PhraseScore[]
  strongest: PhraseScore | null
}

const fmt = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
const range = (p: PhraseScore): string => `${fmt(p.start)}–${fmt(p.end)}`

/**
 * Turns measured numbers into plain, specific advice. Every sentence is
 * triggered by a measured value; nothing here is random or generic filler.
 */
export function buildFeedback(r: ScoreResult, noteName: (midi: number) => string, tolerance: number): Feedback {
  const grade = r.overall >= 85 ? 'Excellent' : r.overall >= 70 ? 'Good' : r.overall >= 50 ? 'Getting there' : 'Keep practising'
  const headline =
    r.overall >= 85
      ? 'You followed the melody very closely.'
      : r.overall >= 70
        ? 'A solid take: most of the melody was right.'
        : r.overall >= 50
          ? 'You have the shape of the melody. A few spots need work.'
          : 'Early days. Loop one phrase at a time and build it up.'
  const items: FeedbackItem[] = []

  // Pitch tendency
  const s = Math.round(r.medianSignedCents)
  if (s <= -20) items.push({ kind: 'tip', text: `You tend to sing slightly flat (about ${-s} cents below the singer on average). Support the breath and think "up" into each note.` })
  else if (s >= 20) items.push({ kind: 'tip', text: `You tend to sing slightly sharp (about ${s} cents above on average). Relax the throat and let notes settle rather than pushing up.` })
  else {
    const c = Math.max(1, Math.abs(s))
    items.push({ kind: 'praise', text: `No overall sharp or flat tendency: your average is within ${c} cent${c === 1 ? '' : 's'} of the singer.` })
  }

  // Problem notes (consistent offsets, at least 35 cents)
  const bad = r.notes.filter((n) => Math.abs(n.meanCents) >= 35).slice(0, 2)
  for (const n of bad) {
    items.push({
      kind: 'tip',
      text: `Your ${noteName(n.midi)}s were ${Math.round(Math.abs(n.meanCents))} cents ${n.meanCents < 0 ? 'flat' : 'sharp'} on average. Try holding that note slowly against the original vocal.`,
    })
  }

  // Timing
  const lag = Math.round(r.medianLagMs)
  if (lag >= 120) items.push({ kind: 'tip', text: `You came in about ${lag} ms late on most phrases. Breathe a little earlier so the note starts on time.` })
  else if (lag <= -120) items.push({ kind: 'tip', text: `You came in about ${-lag} ms early on most phrases. Listen for the singer's entry before you start.` })
  else if (r.timing >= 0.85) items.push({ kind: 'praise', text: 'Your timing was right with the singer.' })

  // Coverage
  const missed = r.phrases.filter((p) => p.coverage < 0.5 && p.scoredFrames >= 80)
  if (r.coverage < 0.75 && missed.length) {
    items.push({ kind: 'tip', text: `You sat out parts of ${missed.length} phrase${missed.length > 1 ? 's' : ''} (e.g. ${range(missed[0]!)}). Sing through them, even softly. It all counts.` })
  }

  if (r.octaveShiftedShare > 0.5) items.push({ kind: 'info', text: 'You sang mostly in a different octave from the singer. That counts as correct here.' })
  items.push({ kind: 'info', text: `${Math.round(r.withinTolerance * 100)}% of your singing was within ±${tolerance} cents of the original.` })

  const practise = r.phrases.filter((p) => p.score < 70 && p.scoredFrames >= 80).sort((a, b) => a.score - b.score).slice(0, 3)
  const strongest = r.phrases.filter((p) => p.scoredFrames >= 80).sort((a, b) => b.score - a.score)[0] ?? null
  if (strongest && strongest.score >= 75) items.unshift({ kind: 'praise', text: `Your strongest phrase was ${range(strongest)} (${strongest.score}).` })
  for (const p of practise) items.push({ kind: 'tip', text: `Practise ${range(p)} (scored ${p.score}). Loop it with Set A / Set B in the Studio.` })

  return { grade, headline, items, practise, strongest }
}
