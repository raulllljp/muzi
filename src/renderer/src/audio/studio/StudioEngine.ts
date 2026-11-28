import { mediaUrl, PITCH_TOLERANCE_CENTS, variantKey, variantUrl, type PitchData } from '@shared/ipc'
import workletUrl from '../pitch/pitchWorklet.ts?worker&url'
import type { PitchFrame, RawAudio } from '../pitch/pitchWorklet'
import { VoiceRecorder } from './voiceRecorder'
import { JumpFilter } from '../pitch/jumpFilter'
import { centsBetween, foldToReference, guidance, hzToMidi, refAt, songTimeAt, type Guidance, type Loop, type PlayAnchor } from './timeline'

export type StudioStatus = 'idle' | 'loading' | 'ready' | 'playing' | 'error'
export type MicState = 'off' | 'starting' | 'on' | 'denied' | 'error'

export interface StudioSnapshot {
  songId: string | null
  status: StudioStatus
  error: string | null
  durationSec: number
  loop: Loop | null
  mic: MicState
  micError: string | null
  micLabel: string
  vocalsVolume: number
  musicVolume: number
  /** Round-trip latency in use (ms) and whether it was calibrated */
  latencyMs: number
  calibrated: boolean
  octaveFree: boolean
  /** Practice speed in percent (100 = original) and key shift in semitones */
  speedPct: number
  semitones: number
  /** Voice recording switched on for this visit (opt-in) */
  recording: boolean
}

/** Live values, mutated in place ~100×/s; read them from animation frames, not React. */
export interface LiveState {
  /** Song time the listener is hearing right now (playhead) */
  heardTime: number
  /** Latest user pitch as MIDI (octave-folded when octave-free), NaN = no voice */
  userMidi: number
  /** Unfolded user pitch */
  rawUserMidi: number
  /** Reference at the moment the user's latest frame belongs to */
  refMidi: number
  cents: number
  octaves: number
  guidance: Guidance
  /** Mic level 0..1 (RMS) and YIN clarity of the latest frame */
  level: number
  clarity: number
  /** performance.now() of the latest voiced frame */
  lastVoiceAt: number
}

const CLARITY_MIN = 0.65 // YIN clarity needed to trust a frame (real voices are breathy)
const START_DELAY = 0.04 // schedule both stems slightly ahead so they start together
const MIC_PATH_SEC = 0.03 // typical USB/wired microphone input delay

/**
 * The Studio's audio engine: plays the separated vocal and instrumental stems
 * in perfect sync (one start time on one clock), optionally looping, captures
 * the microphone through the pitch AudioWorklet, and places every voice frame
 * on the song timeline using the calibrated latency.
 */
export class StudioEngine {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private vocalsGain: GainNode | null = null
  private musicGain: GainNode | null = null
  private stems: { vocals: AudioBuffer; music: AudioBuffer } | null = null
  private sources: AudioBufferSourceNode[] = []
  private anchor: PlayAnchor | null = null
  private offset = 0
  private loadToken = 0
  private workletLoaded = false
  private mic: { stream: MediaStream; node: AudioWorkletNode; source: MediaStreamAudioSourceNode } | null = null
  private listeners = new Set<() => void>()
  private frameListeners = new Set<(frames: PitchFrame[]) => void>()
  private recent: number[] = [] // last voiced raw MIDI values for a steadier readout
  private starting = false
  private playToken = 0
  private jump = new JumpFilter()
  private recorder: VoiceRecorder | null = null

  /** Reference contour (MIDI, NaN = unvoiced) and the user's take on the same 10 ms grid. */
  pitch: PitchData | null = null
  ref = new Float32Array(0)
  /** Reference in the song's original key (ref = baseRef + semitones) */
  private baseRef = new Float32Array(0)
  /** Playback speed factor: song seconds per buffer second (0.85 at 85 %) */
  private rate = 1
  user = new Float32Array(0)
  /** 1 where the frame was played while the mic was on (what gets scored) */
  attempted = new Uint8Array(0)
  hopSec = 0.01
  /** Wall-clock start of the current take (first attempted frame) */
  takeStartedAt = 0
  /** Called when the song plays to its natural end */
  onEnded: (() => void) | null = null

  readonly live: LiveState = {
    heardTime: 0, userMidi: NaN, rawUserMidi: NaN, refMidi: NaN, cents: NaN, octaves: 0,
    guidance: 'none', level: 0, clarity: 0, lastVoiceAt: 0,
  }

  private snap: StudioSnapshot = {
    songId: null, status: 'idle', error: null, durationSec: 0, loop: null,
    mic: 'off', micError: null, micLabel: '', vocalsVolume: 0.5, musicVolume: 0.9,
    latencyMs: -1, calibrated: false, octaveFree: true, speedPct: 100, semitones: 0, recording: false,
  }

  // -- store ------------------------------------------------------------------
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  getSnapshot = (): StudioSnapshot => this.snap
  private update(p: Partial<StudioSnapshot>): void {
    this.snap = { ...this.snap, ...p }
    for (const fn of this.listeners) fn()
  }

  /** Raw pitch frames from the microphone (used by calibration). */
  onFrames(fn: (frames: PitchFrame[]) => void): () => void {
    this.frameListeners.add(fn)
    return () => this.frameListeners.delete(fn)
  }

  // -- graph ------------------------------------------------------------------
  context(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' })
      this.master = this.ctx.createGain()
      this.vocalsGain = this.ctx.createGain()
      this.musicGain = this.ctx.createGain()
      this.vocalsGain.gain.value = this.snap.vocalsVolume
      this.musicGain.gain.value = this.snap.musicVolume
      this.vocalsGain.connect(this.master)
      this.musicGain.connect(this.master)
      this.master.connect(this.ctx.destination)
    }
    return this.ctx
  }

  /** Latency (s) used to place mic frames on the song timeline. */
  get latencySec(): number {
    if (this.snap.latencyMs >= 0) return this.snap.latencyMs / 1000
    const ctx = this.ctx
    // Uncalibrated guess: what the browser reports for output, plus a typical mic path
    return ctx ? (ctx.outputLatency || 0) + ctx.baseLatency + 0.02 : 0.1
  }

  configure(p: Partial<Pick<StudioSnapshot, 'latencyMs' | 'octaveFree' | 'vocalsVolume' | 'musicVolume'>>): void {
    if (p.vocalsVolume !== undefined && this.vocalsGain && this.ctx) this.vocalsGain.gain.setTargetAtTime(p.vocalsVolume, this.ctx.currentTime, 0.02)
    if (p.musicVolume !== undefined && this.musicGain && this.ctx) this.musicGain.gain.setTargetAtTime(p.musicVolume, this.ctx.currentTime, 0.02)
    this.update({ ...p, ...(p.latencyMs !== undefined ? { calibrated: p.latencyMs >= 0 } : {}) })
  }

  async setOutputDevice(deviceId: string): Promise<void> {
    const ctx = this.context() as AudioContext & { setSinkId?: (id: string) => Promise<void> }
    if (ctx.setSinkId) await ctx.setSinkId(deviceId)
  }

  // -- song -------------------------------------------------------------------
  async load(songId: string): Promise<void> {
    if (this.snap.songId === songId && this.stems) return
    const token = ++this.loadToken
    this.stop()
    this.stems = null
    this.offset = 0
    this.update({ songId, status: 'loading', error: null, durationSec: 0, loop: null })
    try {
      const ctx = this.context()
      const get = async (kind: 'vocals' | 'instrumental'): Promise<AudioBuffer> => {
        const r = await fetch(mediaUrl(songId, kind))
        if (!r.ok) throw new Error(`${kind}: HTTP ${r.status}`)
        return ctx.decodeAudioData(await r.arrayBuffer())
      }
      const [vocals, music, pitchRes] = await Promise.all([get('vocals'), get('instrumental'), fetch(mediaUrl(songId, 'pitch'))])
      if (!pitchRes.ok) throw new Error('pitch data missing')
      const pitch = (await pitchRes.json()) as PitchData
      if (token !== this.loadToken) return
      this.stems = { vocals, music }
      this.pitch = pitch
      this.hopSec = pitch.hopSec
      this.baseRef = Float32Array.from(pitch.midi, (m) => (m == null ? NaN : m))
      this.ref = this.baseRef.slice()
      this.rate = 1
      this.user = new Float32Array(pitch.frameCount).fill(NaN)
      this.attempted = new Uint8Array(pitch.frameCount)
      this.takeStartedAt = 0
      this.update({ status: 'ready', durationSec: Math.min(vocals.duration, music.duration), speedPct: 100, semitones: 0 })
      this.recorder = this.snap.recording ? new VoiceRecorder(this.snap.durationSec) : null
    } catch (err) {
      if (token !== this.loadToken) return
      console.error('Studio load failed', err)
      this.update({ status: 'error', error: 'This song could not be loaded. Try analysing it again.' })
    }
  }

  /**
   * Switches to stems rendered at another speed and/or key (already prepared by
   * the engine). Position, loop and play state carry over in song time.
   * A key change shifts the reference line and starts a fresh take, because
   * notes sung in the old key would no longer match.
   */
  async applyVariant(speedPct: number, semitones: number): Promise<void> {
    const songId = this.snap.songId
    if (!songId || !this.stems) return
    if (speedPct === this.snap.speedPct && semitones === this.snap.semitones) return
    const ctx = this.context()
    const original = speedPct === 100 && semitones === 0
    const key = variantKey(speedPct, semitones)
    const get = async (stem: 'vocals' | 'instrumental'): Promise<AudioBuffer> => {
      const r = await fetch(original ? mediaUrl(songId, stem) : variantUrl(songId, key, stem))
      if (!r.ok) throw new Error(`${stem}: HTTP ${r.status}`)
      return ctx.decodeAudioData(await r.arrayBuffer())
    }
    const [vocals, music] = await Promise.all([get('vocals'), get('instrumental')])
    if (this.snap.songId !== songId) return

    const pos = this.getPosition()
    const wasPlaying = this.snap.status === 'playing'
    this.stop()
    this.stems = { vocals, music }
    const speedChanged = speedPct / 100 !== this.rate
    this.rate = speedPct / 100
    this.update({ speedPct, semitones: this.snap.semitones, durationSec: Math.min(vocals.duration, music.duration) * this.rate })
    if (semitones !== this.snap.semitones) {
      this.ref = Float32Array.from(this.baseRef, (m) => m + semitones)
      this.update({ semitones })
      this.clearTake()
    } else if (speedChanged) {
      // The recording is laid out at the old speed; start it afresh at the new one
      this.recorder = this.snap.recording ? new VoiceRecorder(this.snap.durationSec / this.rate) : null
    }
    this.offset = pos
    this.recent = []
    this.jump.reset()
    if (wasPlaying) this.startSources(pos)
  }

  // -- transport ----------------------------------------------------------------
  /**
   * Starts playback. Safe to call repeatedly: a call while a start is pending
   * is ignored, and pause/seek cancel a pending start (waking a Bluetooth
   * output can take a moment, which used to let two starts overlap).
   */
  async play(): Promise<void> {
    if (!this.stems || this.snap.status === 'playing' || this.starting) return
    const ctx = this.context()
    const token = ++this.playToken
    if (ctx.state !== 'running') {
      this.starting = true
      try {
        await ctx.resume()
      } finally {
        this.starting = false
      }
      // Re-read: the status may have changed while we awaited the device
      if (token !== this.playToken || !this.stems || this.getSnapshot().status === ('playing' as StudioStatus)) return
    }
    if (this.offset >= this.snap.durationSec - 0.05) this.offset = this.snap.loop?.start ?? 0
    this.startSources(this.offset)
    this.update({ status: 'playing' })
  }

  /** Number of stem sources currently scheduled (2 while playing, else 0). For tests. */
  activeSources(): number {
    return this.sources.length
  }

  pause(): void {
    this.playToken++ // cancels a start that is still waiting for the device
    if (this.snap.status !== 'playing') return
    this.offset = this.getPosition()
    this.stop()
    this.update({ status: 'ready' })
  }

  toggle(): void {
    if (this.snap.status === 'playing' || this.starting) this.pause()
    else void this.play()
  }

  seek(t: number): void {
    if (!this.stems) return
    this.playToken++
    let pos = Math.min(Math.max(0, t), this.snap.durationSec)
    const loop = this.snap.loop
    if (loop && (pos < loop.start || pos >= loop.end)) pos = loop.start
    if (this.snap.status === 'playing') {
      this.stop()
      this.startSources(pos)
    } else {
      this.offset = pos
    }
    this.recent = []
    this.jump.reset()
  }

  /** Loop a section (A–B). Pass null to stop looping. */
  setLoop(loop: Loop | null): void {
    const valid = loop && loop.end - loop.start >= 1 ? loop : null
    this.update({ loop: valid })
    const pos = this.getPosition()
    if (this.snap.status === 'playing') {
      this.stop()
      this.startSources(valid && (pos < valid.start || pos >= valid.end) ? valid.start : pos)
    } else if (valid && (pos < valid.start || pos >= valid.end)) {
      this.offset = valid.start
    }
  }

  /** Where the audio being scheduled is, in song seconds. */
  getPosition(): number {
    if (this.snap.status !== 'playing' || !this.anchor || !this.ctx) return this.offset
    return Math.min(songTimeAt(this.ctx.currentTime, this.anchor) * this.rate, this.snap.durationSec)
  }

  /** Where the audio the listener is *hearing* is (accounts for output delay, e.g. Bluetooth). */
  getHeardPosition(): number {
    if (this.snap.status !== 'playing' || !this.anchor || !this.ctx) return this.offset
    // Calibration measures output + input delay; a USB/wired mic path is ~30 ms,
    // so the rest is how far behind the scheduled audio your ears are.
    const outDelay = this.snap.latencyMs >= 0 ? Math.max(0, this.latencySec - MIC_PATH_SEC) : this.ctx.outputLatency || 0
    const t = this.ctx.currentTime - outDelay
    const bufT = t < this.anchor.ctxStart ? this.anchor.songStart : songTimeAt(t, this.anchor)
    return Math.min(bufT * this.rate, this.snap.durationSec)
  }

  /** Forget the current take (the user's sung line and any recording of it). */
  clearTake(): void {
    this.user.fill(NaN)
    this.attempted.fill(0)
    this.takeStartedAt = 0
    this.recorder = this.snap.recording ? new VoiceRecorder(this.snap.durationSec / this.rate) : null
  }

  /**
   * Voice recording for the current take (opt-in, off by default). Turning it
   * off discards what was recorded so far.
   */
  setRecording(on: boolean): void {
    this.update({ recording: on })
    this.recorder = on ? (this.recorder ?? new VoiceRecorder(this.snap.durationSec / this.rate)) : null
    this.mic?.node.port.postMessage({ type: 'record', on })
  }

  /** The recorded voice of the current take, if recording was on and anything was sung. */
  takeRecording(): ({ startSample: number; pcm: Int16Array } & { seconds: number }) | null {
    const r = this.recorder?.extract()
    return r ? { ...r, seconds: this.recorder!.spanSec } : null
  }

  private handleRaw(msg: RawAudio): void {
    const lat = this.latencySec
    if (!this.recorder || this.snap.status !== 'playing' || !this.anchor) return
    // Same alignment as the pitch line: this audio answers what was heard `lat` earlier
    let t = msg.t - lat
    let data = msg.data
    if (t < this.anchor.ctxStart) {
      const skip = Math.ceil((this.anchor.ctxStart - t) * msg.sampleRate)
      if (skip >= data.length) return
      data = data.subarray(skip)
      t = this.anchor.ctxStart
    }
    this.recorder.write(songTimeAt(t, this.anchor), data, msg.sampleRate) // buffer (practice) time
  }

  /** Seconds of the song attempted in the current take. */
  attemptedSec(): number {
    let n = 0
    for (let i = 0; i < this.attempted.length; i++) n += this.attempted[i]!
    return n * this.hopSec
  }

  /** Starts both stems at song time `at`. The anchor is kept in buffer time (song time ÷ rate). */
  private startSources(at: number): void {
    this.stop() // never leave an older pair of sources running untracked
    const ctx = this.context()
    const when = ctx.currentTime + START_DELAY
    const r = this.rate
    const loop = this.snap.loop ? { start: this.snap.loop.start / r, end: this.snap.loop.end / r } : null
    at = at / r
    const srcs = [
      [this.stems!.vocals, this.vocalsGain!],
      [this.stems!.music, this.musicGain!],
    ].map(([buf, gain]) => {
      const s = ctx.createBufferSource()
      s.buffer = buf as AudioBuffer
      if (loop) {
        s.loop = true
        s.loopStart = loop.start
        s.loopEnd = loop.end
      }
      s.connect(gain as GainNode)
      s.start(when, at)
      return s
    })
    srcs[0]!.onended = () => {
      if (this.sources[0] !== srcs[0]) return // stopped on purpose
      this.sources = []
      this.anchor = null
      this.offset = this.snap.durationSec
      this.update({ status: 'ready' })
      this.onEnded?.()
    }
    this.sources = srcs
    this.anchor = { ctxStart: when, songStart: at, loop }
  }

  private stop(): void {
    const srcs = this.sources
    this.sources = []
    for (const s of srcs) {
      s.onended = null
      try {
        s.stop()
      } catch {
        /* not started */
      }
      s.disconnect()
    }
    this.anchor = null
  }

  // -- microphone ---------------------------------------------------------------
  async startMic(deviceId: string): Promise<void> {
    this.stopMic()
    this.update({ mic: 'starting', micError: null })
    try {
      const ctx = this.context()
      if (!this.workletLoaded) {
        await ctx.audioWorklet.addModule(workletUrl)
        this.workletLoaded = true
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: deviceId ? { exact: deviceId } : undefined,
          // Raw voice: browser "call" processing would distort pitch and level
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          // Don't force mono: some USB mics deliver the voice on one channel only;
          // the worklet mixes every channel it receives.
        },
      })
      const source = ctx.createMediaStreamSource(stream)
      const node = new AudioWorkletNode(ctx, 'muzi-pitch', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] })
      const mute = ctx.createGain()
      mute.gain.value = 0 // keeps the node pulled by the graph without making the mic audible
      source.connect(node)
      node.connect(mute).connect(ctx.destination)
      node.port.onmessage = (e: MessageEvent<PitchFrame[] | RawAudio>) => {
        if (Array.isArray(e.data)) this.handleFrames(e.data)
        else if (e.data?.kind === 'raw') this.handleRaw(e.data)
      }
      if (this.snap.recording) node.port.postMessage({ type: 'record', on: true })
      this.mic = { stream, node, source }
      await ctx.resume()
      this.update({ mic: 'on', micLabel: stream.getAudioTracks()[0]?.label ?? 'Microphone' })
    } catch (err) {
      const name = (err as DOMException)?.name
      const denied = name === 'NotAllowedError' || name === 'SecurityError'
      this.update({
        mic: denied ? 'denied' : 'error',
        micError: denied
          ? 'Microphone access is blocked. Allow it in Windows Settings › Privacy & security › Microphone, then try again.'
          : name === 'NotFoundError' || name === 'OverconstrainedError'
            ? 'That microphone is not connected. Choose another one in Studio settings.'
            : `Could not start the microphone (${name ?? 'unknown error'}).`,
      })
    }
  }

  stopMic(): void {
    if (!this.mic) return
    this.mic.node.port.onmessage = null
    this.mic.source.disconnect()
    this.mic.node.disconnect()
    for (const t of this.mic.stream.getTracks()) t.stop()
    this.mic = null
    Object.assign(this.live, { userMidi: NaN, rawUserMidi: NaN, cents: NaN, guidance: 'none', level: 0, clarity: 0 })
    this.update({ mic: 'off', micLabel: '' })
  }

  private handleFrames(frames: PitchFrame[]): void {
    for (const fn of this.frameListeners) fn(frames)
    const lat = this.latencySec
    const playing = this.snap.status === 'playing' && this.anchor
    for (const f of frames) {
      this.live.level = f.rms
      this.live.clarity = f.clarity
      // Glitch filter: drops 1–2 frame leaps to harmonics or noise
      const midi = this.jump.push(f.f0 > 0 && f.clarity >= CLARITY_MIN ? hzToMidi(f.f0) : NaN)
      const voiced = Number.isFinite(midi)

      // Place on the song timeline: this voice answers what was heard `lat` earlier
      let songT = NaN
      if (playing && f.t - lat >= this.anchor!.ctxStart) {
        songT = songTimeAt(f.t - lat, this.anchor!) * this.rate
        const i = Math.round(songT / this.hopSec)
        if (i >= 0 && i < this.user.length) {
          this.user[i] = midi
          this.attempted[i] = 1
          if (!this.takeStartedAt) this.takeStartedAt = Date.now()
        }
      }

      if (!voiced) {
        this.recent = []
        this.live.userMidi = this.live.rawUserMidi = this.live.cents = NaN
        this.live.guidance = 'none'
        this.live.refMidi = Number.isFinite(songT) ? refAt(this.ref, this.hopSec, songT) : NaN
        continue
      }
      // Median of the last 5 voiced frames: steady readout, still ~50 ms responsive
      this.recent.push(midi)
      if (this.recent.length > 5) this.recent.shift()
      const steady = [...this.recent].sort((a, b) => a - b)[this.recent.length >> 1]!
      const ref = Number.isFinite(songT) ? refAt(this.ref, this.hopSec, songT) : NaN
      let shown = steady
      let octaves = 0
      if (Number.isFinite(ref) && this.snap.octaveFree) ({ midi: shown, octaves } = foldToReference(steady, ref))
      const cents = Number.isFinite(ref) ? centsBetween(shown, ref) : NaN
      Object.assign(this.live, {
        rawUserMidi: steady, userMidi: shown, refMidi: ref, cents, octaves,
        guidance: guidance(cents, PITCH_TOLERANCE_CENTS), lastVoiceAt: performance.now(),
      })
    }
  }

  /** Stop everything (leaving the Studio). Keeps the AudioContext for next time. */
  release(): void {
    this.pause()
    this.stopMic()
    // Consent is per Studio visit: recording is off again next time
    if (this.snap.recording) this.setRecording(false)
    void this.ctx?.suspend()
  }
}

export const studio = new StudioEngine()

// Dev only: when this file is hot-reloaded, silence the old engine so two
// engines never play at once
import.meta.hot?.dispose(() => {
  studio.release()
  void studio.context().close()
})

// The automated smoke test (and only it) inspects the engine directly
if (location.hash === '#smoke') (window as unknown as { __muziStudio: StudioEngine }).__muziStudio = studio
