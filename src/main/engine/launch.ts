import { runtimeLayout } from '../runtime/layout'
import type { EngineLaunch } from './engineClient'

/** How to start the Python engine, for both the repository and the installed app. */
export function resolveEngineLaunch(): EngineLaunch {
  const l = runtimeLayout()
  const env: Record<string, string> = { MUZI_MODELS_DIR: l.models, MUZI_TOOLS_DIR: l.tools }
  // The installed engine source may sit in a read-only folder; keep bytecode in the data folder.
  if (l.mode === 'installed') env['PYTHONPYCACHEPREFIX'] = l.pycache
  return {
    python: l.python,
    cwd: l.engineSrc,
    args: ['-u', '-m', 'muzi_engine'],
    env,
    missingHint:
      l.mode === 'dev'
        ? 'Run "uv sync --extra cu130" (or --extra cpu) in the engine folder.'
        : 'Muzi’s first-run setup has not finished yet.',
  }
}
