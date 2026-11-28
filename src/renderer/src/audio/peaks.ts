export interface Peaks {
  /** Per-bucket minimum and maximum sample value (mono mix), each in [-1, 1]. */
  min: Float32Array
  max: Float32Array
  /** Largest absolute value across all buckets, for display normalisation. */
  absMax: number
}

/**
 * Reduces audio to `buckets` min/max pairs for drawing a waveform.
 * Channels are averaged to mono. Cost is one pass over the samples
 * (~10 ms for a 4-minute stereo song).
 */
export function computePeaks(channels: Float32Array[], buckets: number): Peaks {
  const length = channels[0]?.length ?? 0
  const n = Math.max(1, Math.min(buckets, length || 1))
  const min = new Float32Array(n)
  const max = new Float32Array(n)
  let absMax = 0
  const per = length / n
  const inv = 1 / Math.max(1, channels.length)

  for (let b = 0; b < n; b++) {
    const start = Math.floor(b * per)
    const end = Math.max(start + 1, Math.floor((b + 1) * per))
    let lo = Infinity
    let hi = -Infinity
    for (let i = start; i < end && i < length; i++) {
      let v = 0
      for (const ch of channels) v += ch[i]!
      v *= inv
      if (v < lo) lo = v
      if (v > hi) hi = v
    }
    if (lo === Infinity) lo = hi = 0
    min[b] = lo
    max[b] = hi
    absMax = Math.max(absMax, Math.abs(lo), Math.abs(hi))
  }
  return { min, max, absMax }
}

export function peaksFromBuffer(buffer: AudioBuffer, buckets: number): Peaks {
  const channels: Float32Array[] = []
  for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c))
  return computePeaks(channels, buckets)
}
