import { app } from 'electron'
import { join } from 'node:path'
import type { EngineLaunch } from './engineClient'

/**
 * Where to find the Python engine.
 * Development: the uv-managed virtual environment in ./engine/.venv.
 * Packaged builds (Phase 9) will point at a bundled runtime in resources/.
 */
export function resolveEngineLaunch(): EngineLaunch {
  const engineDir = app.isPackaged
    ? join(process.resourcesPath, 'engine')
    : join(app.getAppPath(), 'engine')
  const python =
    process.platform === 'win32'
      ? join(engineDir, '.venv', 'Scripts', 'python.exe')
      : join(engineDir, '.venv', 'bin', 'python')
  return { python, cwd: engineDir, args: ['-u', '-m', 'muzi_engine'] }
}
