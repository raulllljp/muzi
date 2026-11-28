const WESTERN = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B']
/** Sargam degrees relative to Sa (komal = flat, tivra = sharp Ma). */
const SARGAM = ['Sa', 're', 'Re', 'ga', 'Ga', 'Ma', 'Ma′', 'Pa', 'dha', 'Dha', 'ni', 'Ni']

/** 60 → "C4" (scientific pitch notation). */
export function midiToName(midi: number): string {
  const n = Math.round(midi)
  return `${WESTERN[((n % 12) + 12) % 12]}${Math.floor(n / 12) - 1}`
}

/** Sargam name of a MIDI note relative to a tonic pitch class (0 = C). */
export function midiToSargam(midi: number, tonicPc: number): string {
  return SARGAM[(((Math.round(midi) - tonicPc) % 12) + 12) % 12]!
}

export function pitchClassName(pc: number): string {
  return WESTERN[((pc % 12) + 12) % 12]!
}
