import { writeFileSync } from 'node:fs'

/**
 * Writes a 16-bit PCM WAV containing a sine wave of known frequency.
 * Used as ground-truth audio in tests (and later for pitch-detection validation).
 */
export function writeSineWav(path: string, opts: { freqHz?: number; seconds?: number; sampleRate?: number; channels?: number; amplitude?: number } = {}): void {
  const { freqHz = 440, seconds = 2, sampleRate = 44_100, channels = 1, amplitude = 0.5 } = opts
  const frames = Math.round(seconds * sampleRate)
  const dataBytes = frames * channels * 2
  const buf = Buffer.alloc(44 + dataBytes)
  buf.write('RIFF', 0, 'latin1')
  buf.writeUInt32LE(36 + dataBytes, 4)
  buf.write('WAVE', 8, 'latin1')
  buf.write('fmt ', 12, 'latin1')
  buf.writeUInt32LE(16, 16) // fmt chunk size
  buf.writeUInt16LE(1, 20) // PCM
  buf.writeUInt16LE(channels, 22)
  buf.writeUInt32LE(sampleRate, 24)
  buf.writeUInt32LE(sampleRate * channels * 2, 28) // byte rate
  buf.writeUInt16LE(channels * 2, 32) // block align
  buf.writeUInt16LE(16, 34) // bits per sample
  buf.write('data', 36, 'latin1')
  buf.writeUInt32LE(dataBytes, 40)
  for (let i = 0; i < frames; i++) {
    const v = Math.round(Math.sin((2 * Math.PI * freqHz * i) / sampleRate) * amplitude * 32767)
    for (let c = 0; c < channels; c++) buf.writeInt16LE(v, 44 + (i * channels + c) * 2)
  }
  writeFileSync(path, buf)
}

/**
 * A synthetic "song": a voice-like harmonic tone singing MIDI `notes` (1.5 s each,
 * 0.25 s gaps, ±30 cent vibrato) over a low C2+G2 drone. Mirrors engine/tests/synth.py.
 */
export function writeMelodyWav(path: string, notes: number[] = [60, 64, 67, 64, 62, 60], sampleRate = 44_100, { drone = true } = {}): void {
  const seg = 1.5
  const gap = 0.25
  const lead = 0.5
  const total = lead + notes.length * (seg + gap) + 0.5
  const n = Math.round(total * sampleRate)
  const f0 = new Float64Array(n)
  notes.forEach((m, i) => {
    const a = lead + i * (seg + gap)
    const f = 440 * 2 ** ((m - 69) / 12)
    for (let s = Math.round(a * sampleRate); s < Math.round((a + seg) * sampleRate); s++) {
      f0[s] = f * 2 ** ((0.3 * Math.sin(2 * Math.PI * 5.5 * (s / sampleRate - a))) / 12)
    }
  })
  const fade = Math.round(0.05 * sampleRate)
  const buf = Buffer.alloc(44 + n * 4)
  buf.write('RIFF', 0, 'latin1')
  buf.writeUInt32LE(36 + n * 4, 4)
  buf.write('WAVEfmt ', 8, 'latin1')
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(2, 22)
  buf.writeUInt32LE(sampleRate, 24)
  buf.writeUInt32LE(sampleRate * 4, 28)
  buf.writeUInt16LE(4, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36, 'latin1')
  buf.writeUInt32LE(n * 4, 40)
  let phase = 0
  let env = 0
  for (let s = 0; s < n; s++) {
    const t = s / sampleRate
    phase += (2 * Math.PI * f0[s]!) / sampleRate
    env += ((f0[s]! > 0 ? 1 : 0) - env) / fade
    let v = 0
    for (let k = 1; k <= 11; k++) v += (0.5 / k) * Math.sin(k * phase) * (1 + 0.1 * Math.sin(2 * Math.PI * 3 * k * t))
    v = v * env * 0.25 + (drone ? 0.15 * Math.sin(2 * Math.PI * 65.4 * t) + 0.1 * Math.sin(2 * Math.PI * 98 * t) : 0)
    const i16 = Math.max(-32768, Math.min(32767, Math.round(v * 32767)))
    buf.writeInt16LE(i16, 44 + s * 4)
    buf.writeInt16LE(i16, 46 + s * 4)
  }
  writeFileSync(path, buf)
}
