# Muzi — Living Project Plan

Muzi is an offline Windows desktop singing coach. It separates the vocals from a song you own, extracts the singer's pitch contour, and scrolls it past a playhead while your live microphone pitch is drawn on top. After each run it produces a transparent **Melody Match** score with specific feedback.

Approved on 2026-11-28. This file is the source of truth for requirements. Changes to approved items are logged in the Decision log at the bottom.

## Requirements (approved)

| Area | Decision |
|---|---|
| Audience | Beginners; personal / portfolio use |
| Feel | Expressive, atmospheric app shell around a calm, precise Studio. No XP or badges; personal bests are marked. |
| Music | Pop/rock (English), Bollywood, Indian classical. Solo singers only. |
| Graph | Smooth reference contour over faint note lanes, user contour as a second line. Axis switches between Western notes and Sargam (relative to the detected tonic). |
| Octaves | Setting; octave-independent by default, strict mode available |
| Scored | Pitch, timing/rhythm, coverage. Lyrics postponed. |
| Mix | Separate volume for original vocal and instrumental |
| Hardware | Bluetooth headphones for output, USB/wired mic for input. No live monitoring in v1. |
| Recording | Opt-in per session, local only |
| Practice controls | Section loop (Phase 4); slow-down and key change (Phase 7). Count-in/metronome dropped (2026-11-29) |
| Scoring | Strict and fixed: ±25 cents, with a secondary "within ±50¢" figure |
| Feedback | Plain language with specific times and numbers |
| Progress | Session history with personal bests (attempt comparison and trend charts dropped, 2026-11-29) |
| Design | Deep indigo + violet/cyan accents; dark and light themes (dark polished first); expressive motion; floating dock |
| Workflow | Core loop first; approve each screen; 21st.dev components via pasted prompts and connector search |

## Architecture

```
Renderer (React + TS + Tailwind + shadcn/ui + Motion)
  ├─ Studio graph: Canvas + requestAnimationFrame, fed from buffers (no React state per frame)
  ├─ Web Audio: playback and mic share one AudioContext clock
  │    └─ AudioWorklet: live YIN/MPM pitch detection (~10 ms hop)
  └─ Scoring Web Worker (pure TypeScript, unit-tested)
        ▲ contextBridge with a fixed allow-list of IPC channels
Main process: SQLite (built-in node:sqlite), file access, Python engine supervisor
        ▲ JSON-RPC 2.0 over stdio (newline-delimited JSON)
Python engine (uv-managed Python 3.12): FFmpeg decode → separation → RMVPE pitch → tonic → confidence → cache
```

- Separation candidates: Demucs `htdemucs_ft` vs Mel-RoFormer (benchmarked in Phase 3).
- Reference pitch: RMVPE; fallbacks torchcrepe / pYIN.
- Bluetooth delay: one-time "sing on the clicks" calibration per output device.
- Data: `%APPDATA%/Muzi/` (database `muzi.db`, per-song folders for stems and pitch data).

## Screens

Dock: **Home · Library · Studio · Progress · Settings**. Song analysis is a panel inside Library. Report opens after a session and from Progress. Progress combines analytics and history. The dock hides in the Studio.

## Scoring (Melody Match) — as implemented in `src/shared/scoring.ts`

1. Scored frames (10 ms): attempted (playing + mic on) ∧ reference voiced ∧ reference reliable.
2. Both contours get a 110 ms rolling median (vibrato centre counts).
3. Phrases split at pauses > 0.15 s (and at the biggest gap when > 8 s). Each phrase may slide ±0.35 s to align with the singer (instead of full DTW: simpler to explain, same leniency). |lag| → **Timing**: full ≤ 80 ms, zero at 400 ms.
4. Pitch credit per frame (octave-folded when "any octave counts"): **full within ±40 c, linear to zero at ±120 c** (lenient, your decision).
5. **Coverage** = singer-voiced frames you sang / scored frames.
6. **Overall = 0.55·Pitch + 0.25·Timing + 0.20·Coverage.** Feedback sentences are each triggered by a measured value (`src/shared/feedback.ts`).

## Roadmap

| Phase | Delivers | Status |
|---|---|---|
| 0. Discovery | Interview, requirements, plan | ✅ Done |
| 1. Foundation | Electron/Vite/React/TS/Tailwind/shadcn, secure IPC, design tokens, app shell + dock, Python engine skeleton, SQLite | ✅ Done (commit 0009512) |
| 2. Import & playback | File picker, drag-and-drop, metadata, decoding, library, playback, waveform | ✅ Done — reviewed by you with real songs |
| 3. Analysis engine | Separation, RMVPE, tonic, confidence, caching, cancel, progress | ✅ Done — reviewed by you on real songs |
| 4. Studio core | Mic capture, live pitch, calibration, Canvas graph, mix, loop | ✅ Done — reviewed by you singing |
| 5. Scoring & Report | Scoring, report, difficult sections, feedback | ✅ Done — reviewed by you singing |
| 6. Visual pass | Screen-by-screen 21st.dev integration with approval | ✅ Closed by your decision: shell, Home and Library (animated search, flux progress) done; remaining screens keep their current design |
| 7. Practice extras | Slow-down, key change, recording & replay | ✅ Done (reviewed by you). Comparison/trends and count-in/metronome dropped by your decision |
| 8. Validation | Profiling, varied songs, error handling | ⏳ |
| 9. Packaging | Small Windows installer + first-run setup (GPU/CPU engine, models), GitHub Releases | ✅ Done: v0.1.0 released at github.com/raulllljp/muzi (public, GPL-3.0) |

## Models and runtime (Phase 3)

| Component | Version / file | Source | Size | Licence |
|---|---|---|---|---|
| PyTorch | 2.14.1+cu130 | download.pytorch.org | 1.9 GB | BSD |
| Mel-RoFormer vocals (default "Quality") | `MelBandRoformer.ckpt` + `bs-roformer==0.3.10` | HF KimberleyJSN/melbandroformer | 871 MB | MIT |
| Demucs htdemucs_ft, vocals model only ("Fast") | `04573f0d-f3cf25b2.th`, `demucs==4.1.0` | dl.fbaipublicfiles.com | 80 MB | MIT |
| RMVPE pitch | `rmvpe.pt` (network re-implemented in `pitch/rmvpe.py`) | HF lj1995/VoiceConversionWebUI | 173 MB | MIT |
| FFmpeg | `imageio-ffmpeg` | PyPI | 37 MB | BSD (FFmpeg LGPL/GPL) |

Models live in `engine/models/` (git-ignored). Per analysed song: ~40–60 MB of FLAC stems + ~0.5 MB pitch JSON in `library/<id>/analysis/`.

**Measured on RTX 4050 (6.4-min songs):** Mel-RoFormer 59 s (6.5× real-time, 2.1 GB VRAM); Demucs 12 s (31×, 0.5 GB); RMVPE ~2 s.
**Pitch accuracy (synthetic ground truth):** median error 0.6–4 cents incl. vibrato and glides; silence confidence 0.001.
**Known limitation:** notes below E2 (82 Hz) get low confidence and are treated as unvoiced (below the range of virtually all lead vocals).

## Open decisions (deferred to their phase)

- None open. (Installer decided in Phase 9, see decision log.)

## Packaging (Phase 9)

**Installer (~60–80 MB, NSIS, per-user, no admin):** the app, the engine *source* (`muzi_engine`, `pyproject.toml`, `uv.lock`), `uv.exe` (Astral, MIT/Apache-2.0) and Rubber Band (GPL v2+). No Python, PyTorch or models inside.

**First-run setup (in the app, once):**
1. Detects an NVIDIA GPU with `nvidia-smi` (driver ≥ 580 → CUDA 13 build, else the CPU build). You can force the CPU build.
2. `uv sync --frozen --extra cu130|cpu` installs CPython 3.12 and the exact locked packages into `%LOCALAPPDATA%\Muzi\runtime\` (~3 GB GPU / ~0.5 GB CPU download). The download cache is deleted afterwards.
3. Downloads the models to `%LOCALAPPDATA%\Muzi\models\`; each file must match its SHA-256 (`src/main/runtime/manifest.ts`) or it is discarded. Downloads resume after a cancel or a dropped connection. The Quality model (0.9 GB) is optional: on by default with a GPU, off on CPU-only PCs (where Fast becomes the default).
4. Starts the engine to check it, then writes `setup.json`. Only then is setup "done"; anything missing later sends you back to setup, and Settings › AI models has **Repair** and **Add the Quality model**.

After that Muzi makes no network requests. Your library and history stay in `%APPDATA%\Muzi` (separate from the replaceable runtime).

**Dev test of a fresh install:** `MUZI_RUNTIME_DIR=<empty folder>` makes a development build use the installed layout there.

## Known risks

- Vocal separation on dense Bollywood mixes with chorus parts.
- Tonic detection on songs that modulate.
- Bluetooth delay drift during long sessions.

## Progress log

- **2026-11-28** — Phase 0 approved. Phase 1 started.
- **2026-11-29** — Phase 1 built: electron-vite 6 / Vite 8 / React 19 / TS 7 / Tailwind 4 scaffold; design tokens (dark + light); secure main/preload with typed IPC allow-list; custom title bar; interim floating dock and aurora background (to be replaced in Phase 6); placeholder screens; working Settings (theme, engine diagnostics, about); SQLite settings store with migrations; Python engine with JSON-RPC, progress and cancellation; dev-only smoke test (`MUZI_SMOKE_TEST=<dir>`).
  Verified (Phase 1): typecheck clean; 5/5 Vitest; 6/6 pytest (incl. cancel < 1 s); smoke test 14/14 in the real Electron window (bridge exposed, no Node in renderer, engine ready, all 5 screens, dock hidden in Studio, task progress + cancel in 23 ms, theme saved to SQLite, invalid IPC input rejected).

- **2026-11-29** — Phase 2 built: songs table (migration 2); importer (extension + magic-byte check, size limit, SHA-256 duplicate detection, tags + artwork via music-metadata, copy into library, cleanup on failure); `muzi-media://` protocol serving library files only; native file picker and window-wide drag-and-drop; Web Audio playback engine (play/pause/seek/restart/volume, sample-accurate clock); canvas waveform with click/drag seek; Library screen (list, search, detail, import progress and results, remove with confirmation). ALAC M4A rejected with a clear message until FFmpeg arrives in Phase 3.
  Verified (Phase 2): typecheck clean; 18/18 Vitest (importer, sniffing, path safety, peaks); smoke test 24/24 in the real window (import, duplicate, non-audio rejected, waveform drawn, playback clock advances, protocol refuses other paths, removal). User review (2026-11-29): importing real songs, play/pause, ±5 s and restart confirmed working.
- **2026-11-29** — Phase 3 built: engine analysis pipeline (FFmpeg decode → Mel-RoFormer or Demucs separation → RMVPE pitch → contour clean-up → tonic → FLAC stems + pitch.json + meta.json, atomic temp-dir swap); `analysis.run` task with progress and cancellation; GPU job lock; main-process AnalysisService queue (statuses none/queued/running/done/failed, crash recovery, cancel restores previous result); migration 3 (`song_analysis`, `analysis_error`); media protocol serves vocals/instrumental/pitch; Library analysis card (Quality/Fast model choice, live progress, cancel, stats, stem audition Original/Vocals/Instrumental, pitch overview with uncertainty shading and Western/Sargam labels).
  Verified (Phase 3): 23/23 pytest (RMVPE accuracy on synthetic voices, full pipeline on a synthetic song: 6/6 notes within 2 c, tonic C, stems sum to original; cancel leaves no files; protocol deadlock regression); 21/21 Vitest; smoke test 32/32 incl. in-app analysis of a synthetic song (13 s, melody 59.99/64.01/67.01 vs 60/64/67). Benchmarked both separators on your two songs (stems in `benchmark/` for listening).
  Bug found and fixed: engine deadlock on Windows when a worker thread loaded native libraries while the main thread had a blocking stdin read → non-blocking pipe polling (regression test added).
  False alarm, corrected: I believed song records had been lost from the database. In fact Claude's own tools are redirected by Windows (MSIX app virtualization) to a private copy of `%APPDATA%` (`%LOCALAPPDATA%\Packages\Claude_*\LocalCache\Roaming\Muzi`), created by the first Phase 1 smoke test before it used a throwaway folder. Your real database was intact throughout (verified read-only from the terminal: both songs present, schema v3). The rollback journal and startup orphan recovery were kept as cheap defensive measures. **Lesson: inspect real user data only from the terminal tab, read-only.**

- **2026-11-29** — Phase 4 built: YIN pitch detector + 16 kHz downsampler (pure TS); AudioWorklet producing a pitch frame every 10 ms stamped with AudioContext time; StudioEngine (vocal + instrumental stems started at one scheduled time on one clock, native A–B looping, separate voice/music gain, output device via setSinkId, raw mic capture with browser processing off, voice frames mapped onto the song timeline using the calibrated latency, octave folding); latency calibration (10 clicks, "ta" onsets, median + consistency checks); scrolling Canvas graph (3 s past / 6 s ahead, eased auto-range, tolerance band, user line green/amber by accuracy, target ring + live dot, off-screen arrows, uncertainty + loop shading, Western/Sargam lanes); live readout (target, you, cents meter, higher/lower/on, octave note, mic level); Studio settings (mic, output, delay ±10 ms, calibrate, notation, any-octave); "Practise in Studio" from the Library.
  Verified (Phase 4): 49/49 Vitest (YIN 82 Hz–988 Hz within 5 c, noise, octave-trap, downsampler; timeline/loop maths; octave folding; latency estimator recovers 240 ms within 15 ms and rejects sloppy runs); smoke 40/40 with a WAV file as the microphone: live readout follows the melody, and with mic + song started together **82/82 graded readings were "On pitch"** (end-to-end timeline alignment).
  Not verifiable automatically: calibration with real Bluetooth headphones and a real voice.
  User review (2026-11-29): sang in the Studio; asked for lenient scoring and noted the user line looked fragmented.
- **2026-11-29** — Phase 5 built: live tracking made less fragmented (YIN threshold 0.20, clarity ≥ 0.65, 40 ms gap bridging), green zone ±40 c; lenient Melody Match scoring with per-phrase alignment, per-phrase scores, note tendencies; plain-language feedback; sessions (migration 4: scores in SQLite, sung line in `library/<id>/sessions/<sid>.json`, validated, cascade-deleted with the song); "Finish & score" plus automatic scoring when the song ends; Report screen (animated score dial, breakdown, aligned take-vs-original graph with phrase strip, feedback, "Loop it" for weak sections, last-time and personal-best comparison, formula footnote); Progress lists sessions.
  Follow-up after your test (sparse line with vertical spikes): jump filter (a leap > 7 semitones must be confirmed by 3 frames, removes harmonic/noise glitches), all mic channels mixed (some USB mics put the voice on one channel), silence gate −54 → −60 dBFS, and a **Mic check** in Studio settings (level, clear-pitch share, background noise → plain advice). 85/85 Vitest, smoke 47/47.
  Your review: after lowering the mic input level (Mic check said "too loud", i.e. clipping), the line became much more continuous. Added on request: delete takes from Progress and from the Report (with confirmation). Smoke 49/49.
  Verified (Phase 5): 75/75 Vitest (simulated singers: perfect ≥ 99, 30 c sharp = full credit, 80 c = half, octave-low folding, 200 ms late, missing half, unattempted/unreliable excluded, wrong notes < 45, weak phrase located; 6.5-min song scored in ~100 ms; feedback texts; session store validation and cascade); smoke 46/46: fake singer's full take auto-scored **100**, feedback shown, session saved, too-short take explained and not saved.

- **2026-11-29** — Phase 7 (part 1): speed (70–100 %) and key (−6…+6 st). Rubber Band 4.0.0 CLI (signed by Particular Programs Ltd) in `engine/tools/rubberband/` (git-ignored). Engine `variant.render`: stems cut into 20 s chunks, rendered in parallel with the R3 engine (formant preservation on vocals), phase-aligned (±10 ms cross-correlation) and crossfaded, soft-limited, cached in `analysis/variants/<key>/`. Studio: Speed select + Key stepper; renders in the background while you keep practising, then switches at the same song position; the clock, loops, pitch line and reports stay in song time; key shifts the reference (Sa moves too) and starts a fresh take. Sessions record speed/key; the Report shows them and shifts its graph accordingly.
  Measured: full 6.5-min song at 85 % / −2 renders in ~37 s (vs ~5 min unchunked). R2 engine rejected (only ~4 % faster overall here, 14 c error at joins).
  **Bugs you found, fixed (2026-11-29):** (1) *Playback stacking / starting on its own*: `play()` awaited the audio device waking (slow with Bluetooth), so two quick starts (e.g. Space with the Play button focused = shortcut + button click) created two source pairs; the untracked one kept playing. Fix: starting always stops existing sources first, concurrent starts are ignored, pause/seek cancel a pending start, Space is left to a focused button (Studio and Library engines). (2) *Key change stuck on "Preparing"*: repeated clicks cancelled renders, but cancellation only took effect after a ~20 s chunk, and same-key renders shared a temp folder, so a cancelled render's cleanup deleted its replacement's files ("cannot find the file specified"). Fix: unique temp folder per render, cancel kills Rubber Band within 0.2 s, main waits for a cancelled render to stop and joins a render already producing the same key, clicks settle 0.7 s before rendering, stale temp folders cleaned. Regression tests: 2 engine tests + 2 smoke checks (source count never exceeds one pair; rapid key clicks settle on the last). Engine 30/30, smoke 55/55.
  Verified: 5 engine tests (duration exact, pitch within 10 c including at chunk joins, no level dips at joins, cache, cancel, validation); smoke 53/53 (80 % plays 0.8× real time; key −2 targets A♯3 D4 F4 vs C4 E4 G4; report shows "80% speed, key −2").

- **2026-11-29** — Phase 7 (part 2): voice recording & replay. Opt-in "Record voice" toggle in the Studio, off by default and reset every visit, with a REC indicator. The pitch worklet forwards raw mic audio (only while recording) stamped with the audio clock; `VoiceRecorder` places it on the practice timeline with the same latency correction as the pitch line (16-bit mono, 24 kHz; re-sung sections overwrite). On "Finish & score" the voice is saved next to the take (WAV → Ogg/Opus by the engine, ~0.3 MB/min; WAV kept if compression fails), migration 5 `sessions.recording_json`, served via `muzi-media://song/<id>/session/<sid>/voice`. Report: "Listen back" (Just me / Me + music / Me + original, at the practised speed and key), click a phrase to replay from it, playhead on the graph. Settings › Privacy: recording count/size and "Delete all recordings" (scores kept). Deleting a take deletes its recording.
  Your review: "the recording is nowhere to be shown". Your takes had no recording (verified read-only): recording is opt-in and the toggle was easy to miss, and the report said nothing when a take wasn't recorded. Fixed: the report always has a "Listen back" section explaining why there's no recording (off / nothing captured / save failed), and the Studio shows a hint under the Record voice button. Also: analysis now retries once automatically after a transient CUDA error (seen once in testing). Smoke 64/64.
  Verified: 5 recorder unit tests, 4 session-store recording tests, engine Opus test; smoke 63/63 (6.4 s recorded → 28 KB Opus starting at the song start, real voice level, replay plays, consent resets per visit, delete-all keeps scores).

- **2026-11-29** — Phase 6 (shell), approved by you: 21st.dev **Magnetic Dock** (Motiq / @rmahammad, MIT; tokens mapped to Muzi, current-screen dot, click-through hover zone, idle wave off, loop stops when settled) and **Aurora Background** (@pulkitxm, no licence stated — attribution kept; may be rewritten before public release; ¼-resolution canvas at 30 fps, paused in the Studio, hidden window and reduced motion respected, colours from Muzi's aurora tokens). Smoke 64/64. 21st.dev free tier: 2 component retrievals per day — Voice Orb (Caliper UI, @sarmaasis) pending for Home.
- **2026-11-29** — Phase 6 (Home), built from your pasted 21st.dev prompts: **Voice Orb** (Caliper UI; driven by the real microphone as a warm-up that names the note you sing; stops animating at rest; Muzi colours), **Coverflow Carousel** (recent songs from your own album art, offline; click/Enter on the centre cover opens the Studio or Library; a drag never counts as a click; loops only with 4+ songs; Motion caption), **Interactive Grid** (violet cell glow over the stats). Plus a "Continue practising" quick start and weekly stats with counting numbers. No licence stated for these three components: attribution kept. Placeholders removed. The smoke-test window now ignores the real mouse (a stray click once navigated mid-test). Smoke 69/69.

- **2026-11-29** — Phase 6 (Library), from your pasted prompts: **Border Beam** search (npm `border-beam` 1.4.1, MIT, vetted: no dependencies, no install scripts, no network/eval; beam only while searching; follows the theme) and **Progressive Flux Loader** for analysis progress (imported from Muzi's existing `motion` instead of installing `framer-motion`; violet→cyan; phase labels at the engine's real stage boundaries). Smoke 71/71 (the bar followed Decoding → Loading model → Separating → Tracing melody → Finding Sa).
- **2026-11-29** — **UI design phase closed (your decision).** Studio chrome, Report, Progress and Settings keep their current design. Next: launching (Phase 9).
- **2026-11-29** — **Phase 9 packaging built.** `npm run dist` → `release/Muzi-Setup-0.1.0.exe` (138 MB; NSIS, per-user, no admin; app icon; GPL-3.0 licence page; uninstaller offers to remove the downloaded engine/models and always keeps your library). First-run setup tested from scratch in throwaway folders:
  - **GPU (RTX 4050):** ~3 min for Python + PyTorch CUDA + all three models (checksums verified), engine on CUDA; full smoke test 71/71 on that runtime.
  - **CPU build (GPU ignored):** ~1.5 min, 1.1 GB, Quality model skipped, Fast default; smoke 71/71 (with the Quality model added).
  - Measured on CPU: Mel-RoFormer ~14 s per 8 s of audio (a 6.5-min song ≈ 20+ min), confirming Fast as the CPU default.
  - Fixed along the way: setup retries if antivirus briefly locks a file; setup progress never runs backwards; **Mic check bug** — someone singing without pausing was told "Muzi barely heard you" (regression test added); Cancel on CPU waits at most one chunk (batch of 1 on CPU).
  - **Your install test found a bug:** on a brand-new PC the data folder `%LOCALAPPDATA%\Muzi` doesn't exist yet, and starting uv inside a missing folder fails with a misleading "uv.exe not found" (ENOENT). My tests had always pre-created the folder. Fixed: setup creates it first.
  - You installed it and ran first-run setup successfully on your PC. Not yet tested: uninstall, and a PC without an NVIDIA GPU.
- **2026-11-29** — **v0.1.1 fixes from your use of the installed app:**
  - **Microphones showed as "Unnamed device"** only in the installed app. The permission check compared Chromium's origin, which for a local `file://` page is just `file:///`, so it failed and Windows device names were hidden. Now it checks the page's full URL. Smoke test check added (it reproduced "denied" before the fix).
  - **Reinstall setup kept saying "A file was busy"**, but the real cause was your connection timing out to files.pythonhosted.org (pypi.org took 15 s, the file server timed out). Setup now waits up to 5 min per download with 8 retries, and messages say what really happened (network vs locked file). Unit tests use the real messages.

## Decision log

- 2026-11-28 — Screens merged: Analysis into Library; Analytics + History into Progress.
- 2026-11-28 — Slow-down, key change and count-in moved from v1 core to Phase 7.
- 2026-11-29 — **SQLite driver: Node's built-in `node:sqlite` instead of `better-sqlite3`.** No prebuilt better-sqlite3 binary exists for Electron 45 and compiling needs Visual Studio C++ tools. `node:sqlite` ships inside Electron (SQLite 3.54), needs no native build or packaging, and has a near-identical synchronous API. Trade-off: still marked experimental in Node 24.
- 2026-11-29 — **Imported songs are copied into `%APPDATA%/Muzi/library/<id>/`.** The library survives the original being moved, and analysis caches key on the copy. Original files are never modified. ~5–10 MB per song.
- 2026-11-29 — **Own canvas waveform instead of WaveSurfer.js.** WaveSurfer drives its own playback; Muzi needs a single Web Audio clock that the Studio will sync mic input and the pitch graph to. A ~150-line canvas waveform reads position from that clock directly.
- 2026-11-29 — **Mel-RoFormer is the default separator, Demucs the "Fast" option.** On your songs Mel-RoFormer found 3–4 % more singing at equal pitch confidence; on a synthetic ground-truth song it recovered 6/6 notes vs Demucs 4/6 (Demucs also got the tonic wrong). 5× slower, but ~1 min per song, once.
- 2026-11-29 — **SQLite rollback journal + FULL sync instead of WAL.** Every commit lands in `muzi.db` itself; Muzi is single-process so WAL brings no benefit. (Prompted by a suspected data loss that turned out to be a false alarm; see progress log.)
- 2026-11-29 — **The Studio will play the separated stems, not the original file.** Stems and pitch come from the same FFmpeg decode, so they are sample-aligned; MP3 decoders can disagree on encoder delay by ~25 ms.
- 2026-11-29 — **Distribution changed (your decision):** from personal/portfolio to **free sharing with friends / public, as open source under GPL-3.0**. Consequences: Rubber Band (GPL) approved for speed/key; an open-source licences page is needed; non-NVIDIA PCs must work (CPU fallback, "Fast" default there); installer approach revisited in Phase 9; unsigned installer shows a SmartScreen warning (accepted for now).
- 2026-11-29 — **Scoring made lenient (your decision, replaces "strict ±25 c fixed"):** real singing against a reference is never exact, so full pitch credit within ±40 c (green zone), partial credit fading to zero at ±120 c, generous timing tolerance. Details under Phase 5.
- 2026-11-29 — **Scope cut (your decision):** attempt comparison, score-trend charts and count-in/metronome are removed from the plan. Progress keeps the session list with personal bests; the report keeps "last time" and "personal best". Phase 7 is complete.
- 2026-11-29 — **Speed/key via Rubber Band's official CLI, not the `pylibrb` binding:** the CLI is from the authors, signed, GPL v2+, and running it as a separate program keeps licensing simple. Rendered offline per combination and cached rather than real-time, for quality.
- 2026-11-29 — **The Studio clock shows song time at any speed**, so timestamps (loops, phrases, "Loop it", reports) are the same whatever speed you practise at.
- 2026-11-29 — **Scoring runs on the UI thread, not a Web Worker:** a full 6.5-minute song scores in ~100 ms, once per take.
- 2026-11-29 — **Order:** Phase 5 (scoring and report) next, then speed (70–100 %) and key (±6 st) via Rubber Band as an early Phase 7 item.
- 2026-11-29 — **Live pitch: YIN in an AudioWorklet at 16 kHz**, not the Python engine. Runs on the audio thread with no IPC hop, shares the playback clock, ~10 ms resolution; RMVPE (offline) stays the reference.
- 2026-11-29 — **Mic opened raw** (echo cancellation, noise suppression and auto-gain off): call-style processing distorts pitch and level. Works because you use headphones.
- 2026-11-29 — Smoke-test helpers are currently bundled into the main process; strip them from production builds in Phase 9. → Done: loaded on demand only in smoke mode.
- 2026-11-29 — **Installer: small + first-run setup (your decision)**, so each PC downloads only what it needs (GPU or CPU PyTorch) and the installer stays under GitHub's 2 GB release-file limit. **Hosting: public GitHub repository, GPL-3.0, installer on Releases (your decision).**
- 2026-11-29 — **PyTorch build chosen at install time via uv extras** (`cu130` / `cpu`, declared as conflicting) from one `uv.lock`, so both builds are reproducible. Development now uses `uv sync --extra cu130`.
- 2026-11-29 — **Playback via Web Audio `AudioBuffer`, not `<audio>`.** Whole song decoded in memory for instant seeking and sample-accurate timing (needed in Phase 4).
