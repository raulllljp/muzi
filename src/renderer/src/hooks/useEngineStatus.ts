import { useEffect, useState } from 'react'
import type { EngineStatus } from '@shared/ipc'

/** Live status of the Python audio engine. */
export function useEngineStatus(): EngineStatus {
  const [status, setStatus] = useState<EngineStatus>({ state: 'starting', restarts: 0 })
  useEffect(() => {
    void window.muzi.engine.status().then(setStatus)
    return window.muzi.engine.onStatus(setStatus)
  }, [])
  return status
}
