import { describe, expect, it } from 'vitest'
import { REC_RATE, VoiceRecorder } from './voiceRecorder'

const sine = (hz: number, sec: number, rate: number, amp = 0.5): Float32Array =>
  Float32Array.from({ length: Math.round(sec * rate) }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / rate))

describe('VoiceRecorder', () => {
  it('places audio at its timeline position and resamples 48 kHz → 24 kHz', () => {
    const r = new VoiceRecorder(10)
    r.write(2.0, sine(440, 1, 48_000), 48_000)
    const out = r.extract()!
    expect(out.startSample).toBe(2 * REC_RATE)
    expect(out.pcm.length).toBeCloseTo(REC_RATE, -1)
    // 440 Hz: zero crossings per second ≈ 880
    let crossings = 0
    for (let i = 1; i < out.pcm.length; i++) if (out.pcm[i - 1]! < 0 !== out.pcm[i]! < 0) crossings++
    expect(Math.abs(crossings - 880)).toBeLessThan(4)
    // amplitude preserved
    expect(Math.max(...out.pcm)).toBeGreaterThan(0.48 * 32767)
  })

  it('handles 44.1 kHz input', () => {
    const r = new VoiceRecorder(5)
    r.write(0.5, sine(220, 2, 44_100), 44_100)
    expect(r.spanSec).toBeCloseTo(2, 2)
  })

  it('consecutive blocks join seamlessly', () => {
    const r = new VoiceRecorder(5)
    const whole = sine(300, 1, 48_000)
    for (let i = 0; i < whole.length; i += 4800) r.write(1 + i / 48_000, whole.subarray(i, i + 4800), 48_000)
    const out = r.extract()!.pcm
    let maxStep = 0
    for (let i = 1; i < out.length; i++) maxStep = Math.max(maxStep, Math.abs(out[i]! - out[i - 1]!))
    // largest sample-to-sample step of a 300 Hz sine at 24 kHz ≈ 2π·300/24000·0.5·32767 ≈ 1287
    expect(maxStep).toBeLessThan(1400)
  })

  it('re-singing a section overwrites it (like loops do)', () => {
    const r = new VoiceRecorder(5)
    r.write(1, sine(200, 1, 48_000, 0.5), 48_000)
    r.write(1, new Float32Array(48_000), 48_000) // silence over the same second
    expect(Math.max(...r.extract()!.pcm.map(Math.abs))).toBe(0)
  })

  it('reports nothing before any audio', () => {
    expect(new VoiceRecorder(3).extract()).toBeNull()
  })
})
