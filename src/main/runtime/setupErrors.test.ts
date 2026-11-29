import { describe, expect, it } from 'vitest'
import { friendly, retryReason } from './setupErrors'

// Real uv output seen during setup on a slow connection (2026-11-29)
const UV_NETWORK = new Error(
  'Installing Python packages failed (code 2). error: Failed to download `scipy==1.18.1` Caused by: error sending request for url (https://files.pythonhosted.org/packages/…) Caused by: client error (Connect) Caused by: operation timed out',
)
// Real uv output when a fresh download was locked (2026-11-29)
const UV_LOCKED = new Error(
  'Installing Python packages failed (code 1). C:\\Users\\x\\AppData\\Local\\Muzi\\runtime\\uv-cache\\archive-v0\\1RyV: Access is denied. (os error 5)',
)

describe('setup error messages', () => {
  it('regression: a network failure is not reported as a busy file', () => {
    expect(retryReason(UV_NETWORK)).toMatch(/download server/)
    expect(friendly(UV_NETWORK)).toMatch(/internet connection/)
  })
  it('a locked file is explained as such', () => {
    expect(retryReason(UV_LOCKED)).toMatch(/busy/)
    expect(friendly(UV_LOCKED)).toMatch(/antivirus/)
  })
  it('model downloads that fail in Chromium count as network errors', () => {
    expect(friendly(new Error('net::ERR_CONNECTION_RESET'))).toMatch(/internet connection/)
  })
  it('a full disk says so', () => {
    expect(friendly(new Error('ENOSPC: no space left on device'))).toMatch(/disk is full/)
  })
  it('anything else is shown as-is', () => {
    expect(friendly(new Error('Something odd'))).toBe('Something odd')
  })
})
