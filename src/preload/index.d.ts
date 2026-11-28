import type { MuziApi } from '../shared/ipc'

declare global {
  interface Window {
    muzi: MuziApi
  }
}

export {}
