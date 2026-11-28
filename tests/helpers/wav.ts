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
