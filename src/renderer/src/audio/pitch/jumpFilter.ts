/**
 * Rejects pitch glitches: single-frame leaps to a harmonic, a sub-harmonic or
 * noise. A voice cannot jump more than a few semitones in 10 ms and stay there
 * for only one or two frames, so:
 *
 *  - a frame within MAX_JUMP semitones of the recent median is accepted;
 *  - a bigger jump is held as a candidate and only accepted once CONFIRM
 *    consecutive frames agree with each other (a real leap: costs ~20 ms);
 *  - after a pause longer than RESET_GAP frames the history is cleared, so a
 *    new phrase may start on any note.
 */
export const MAX_JUMP = 7 // semitones
const CONFIRM = 3
const AGREE = 1 // semitones between candidate frames
const RESET_GAP = 25 // frames (250 ms)
const HISTORY = 8

export class JumpFilter {
  private history: number[] = []
  private candidates: number[] = []
  private gap = 0

  /** Feed one frame (MIDI or NaN). Returns the value to use, or NaN if rejected / unvoiced. */
  push(midi: number): number {
    if (!Number.isFinite(midi)) {
      if (++this.gap > RESET_GAP) this.history = []
      this.candidates = []
      return NaN
    }
    this.gap = 0
    if (this.history.length < 3 || Math.abs(midi - this.median()) <= MAX_JUMP) {
      this.candidates = []
      return this.accept(midi)
    }
    // Big jump: needs confirmation from the following frames
    if (this.candidates.length && Math.abs(midi - this.candidates[this.candidates.length - 1]!) > AGREE) this.candidates = []
    this.candidates.push(midi)
    if (this.candidates.length >= CONFIRM) {
      this.history = [...this.candidates]
      this.candidates = []
      return this.accept(midi)
    }
    return NaN
  }

  reset(): void {
    this.history = []
    this.candidates = []
    this.gap = 0
  }

  private accept(m: number): number {
    this.history.push(m)
    if (this.history.length > HISTORY) this.history.shift()
    return m
  }

  private median(): number {
    const s = [...this.history].sort((a, b) => a - b)
    return s[s.length >> 1]!
  }
}
