# Muzi

An offline desktop singing coach. Import a song you own; Muzi isolates the singer's vocal, extracts their pitch contour and scrolls it past a playhead while your live microphone pitch is drawn on top. After each run you get a transparent **Melody Match** score with specific feedback.

See [docs/PLAN.md](docs/PLAN.md) for requirements, architecture, roadmap and progress.

## Requirements (development)

- Windows 10/11
- Node.js 22+
- [uv](https://docs.astral.sh/uv/) (manages the engine's Python 3.12 automatically)

## First-time setup

```powershell
npm install
cd engine; uv sync; cd ..
```

## Everyday commands

| Command | What it does |
|---|---|
| `npm run dev` | Start Muzi with hot reload |
| `npm run build` | Production build into `out/` |
| `npm run typecheck` | TypeScript checks for main, preload and renderer |
| `npm test` | TypeScript unit tests (Vitest) |
| `cd engine; uv run pytest` | Python engine tests |

## Project layout

```
src/
  main/        Electron main process: window, security, IPC, SQLite, engine supervisor
  preload/     The only bridge to the UI (window.muzi); exposes a fixed API, nothing else
  shared/      Types and channel names shared by main, preload and renderer
  renderer/    React UI (screens, shell, design tokens in styles/globals.css)
engine/        Python audio engine (JSON-RPC over stdio)
docs/          Living plan and decisions
```

## Data

Everything stays on your computer in `%APPDATA%\Muzi` (database `muzi.db`; song analysis and recordings arrive in later phases). Muzi makes no network requests.
