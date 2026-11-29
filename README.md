# Muzi

**A free, offline singing coach for Windows.** Import a song you own; Muzi separates the singer's voice, traces their melody, and scrolls it past a playhead while your own voice is drawn on top, live. After each take you get a **Melody Match** score with plain, specific feedback on where you drifted and by how much.

Made for beginners who sing pop, Bollywood and Indian classical (solo singers work best). Western note names or Sargam (Sa Re Ga), your choice.

## Features

- **Live pitch graph:** the singer's melody over note lanes, your voice on top, in real time
- **Melody Match score:** pitch, timing and coverage, with the hardest sections called out
- **Practice tools:** loop a section, slow down to 70 %, change key by ±6 semitones (your own range)
- **Listen to the parts:** original, vocals only or instrumental, and an adjustable vocals/music mix
- **History:** every take saved with its score; optionally record your voice and listen back
- **Private:** analysis runs on your computer; after the one-time setup Muzi never goes online

## Download and install

1. Download **`Muzi-Setup-x.y.z.exe`** from the [Releases](../../releases/latest) page.
2. Run it. Windows may show **"Windows protected your PC"** because the installer isn't code-signed (that costs money; Muzi is a free hobby project). Click **More info › Run anyway**.
3. Open Muzi and click **Set up Muzi**. It downloads what *your* PC needs, once:
   - **NVIDIA graphics card** (driver 580+): GPU engine, ~3.6 GB in total. A 6-minute song is analysed in about a minute.
   - **Any other PC:** CPU engine, ~0.8 GB. Uses the "Fast" separator by default; analysis takes noticeably longer than on a GPU.

**Requirements:** Windows 10 or 11 (64-bit), ~5 GB free disk space, **headphones** (so the mic hears only you) and a microphone.

**Uninstalling** asks whether to remove the downloaded engine; your songs and scores are kept in `%APPDATA%\Muzi` unless you delete that folder.

## Using it

1. **Library:** drop in an MP3/WAV/FLAC/M4A, then click **Analyse**.
2. **Studio:** do the one-time latency calibration (it measures your headphone delay), switch the mic on, press Play and sing.
3. **Report:** see your score, which phrases were sharp, flat, early or late, and practise the hardest bit in a loop.

Tip: if your line looks broken up, open Studio settings › **Check microphone**; it tells you if the mic is too quiet or too loud.

## For developers

Electron + React + TypeScript UI, Python audio engine (PyTorch: Mel-RoFormer / Demucs separation, RMVPE pitch), SQLite, Rubber Band for speed/key. See [docs/PLAN.md](docs/PLAN.md) for the architecture, decisions and progress log.

**Setup** (Windows, Node.js 22+, [uv](https://docs.astral.sh/uv/)):

```powershell
npm install
cd engine; uv sync --extra cu130; cd ..   # or --extra cpu without an NVIDIA GPU
```

The AI models (`engine/models/`) and Rubber Band (`engine/tools/rubberband/`) are not in the repository; see `src/main/runtime/manifest.ts` for the download links and checksums.

| Command | What it does |
|---|---|
| `npm run dev` | Start Muzi with hot reload |
| `npm run typecheck` / `npm test` | TypeScript checks / unit tests |
| `cd engine; uv run pytest` | Engine tests |
| `npm run dist` | Build the installer into `release/` (needs `vendor/uv/uv.exe`) |

## Licence

Muzi is free software under the [GNU GPL v3.0 or later](LICENSE). It builds on many open-source projects and openly licensed AI models; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
