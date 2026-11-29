import { useEffect, useState } from 'react'
import type { SetupStatus } from '@shared/ipc'

/** First-run setup status (null until the first answer arrives). */
export function useSetupStatus(): SetupStatus | null {
  const [status, setStatus] = useState<SetupStatus | null>(null)
  useEffect(() => {
    void window.muzi.setup.status().then(setStatus)
    return window.muzi.setup.onStatus(setStatus)
  }, [])
  return status
}
