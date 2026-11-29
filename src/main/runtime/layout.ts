import { app } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Where Muzi's engine pieces live.
 *
 * dev        – the repository: engine/.venv, engine/models, engine/tools (set up by hand).
 * installed  – the installer ships only the engine *source*, uv and Rubber Band
 *              (resources/). First-run setup fills a per-user folder:
 *              %LOCALAPPDATA%\Muzi\  runtime\python  (uv-managed CPython 3.12)
 *                                    runtime\venv    (PyTorch + engine packages)
 *                                    models\         (AI model weights)
 *                                    setup.json      (what was installed, written last)
 *
 * MUZI_RUNTIME_DIR switches a development build to the installed layout in a
 * throwaway folder, so first-run setup can be tested without touching anything.
 */
export interface RuntimeLayout {
  mode: 'dev' | 'installed'
  /** muzi_engine package + pyproject.toml + uv.lock */
  engineSrc: string
  /** Writable root (installed mode) */
  root: string
  venv: string
  python: string
  models: string
  tools: string
  /** uv executable, or null in dev mode */
  uv: string | null
  pythonInstalls: string
  uvCache: string
  pycache: string
  marker: string
}

let cached: RuntimeLayout | null = null

export function runtimeLayout(): RuntimeLayout {
  if (cached) return cached
  const testRoot = !app.isPackaged ? process.env['MUZI_RUNTIME_DIR'] : undefined
  const repoEngine = join(app.getAppPath(), 'engine')

  if (!app.isPackaged && !testRoot) {
    const venv = join(repoEngine, '.venv')
    cached = {
      mode: 'dev',
      engineSrc: repoEngine,
      root: repoEngine,
      venv,
      python: join(venv, 'Scripts', 'python.exe'),
      models: join(repoEngine, 'models'),
      tools: join(repoEngine, 'tools'),
      uv: null,
      pythonInstalls: '',
      uvCache: '',
      pycache: '',
      marker: '',
    }
    return cached
  }

  const root = testRoot ?? join(process.env['LOCALAPPDATA'] ?? join(app.getPath('home'), 'AppData', 'Local'), 'Muzi')
  const resources = app.isPackaged ? process.resourcesPath : null
  const venv = join(root, 'runtime', 'venv')
  // Dev test of the installed layout: use a uv copied into vendor/, else the one on PATH.
  const devUv = join(app.getAppPath(), 'vendor', 'uv', 'uv.exe')
  cached = {
    mode: 'installed',
    engineSrc: resources ? join(resources, 'engine') : repoEngine,
    root,
    venv,
    python: join(venv, 'Scripts', 'python.exe'),
    models: join(root, 'models'),
    tools: resources ? join(resources, 'tools') : join(repoEngine, 'tools'),
    uv: resources ? join(resources, 'uv', 'uv.exe') : existsSync(devUv) ? devUv : 'uv',
    pythonInstalls: join(root, 'runtime', 'python'),
    uvCache: join(root, 'runtime', 'uv-cache'),
    pycache: join(root, 'runtime', 'pycache'),
    marker: join(root, 'setup.json'),
  }
  return cached
}
