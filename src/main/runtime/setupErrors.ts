/** Turns setup failures into plain advice (kept free of Electron so it can be unit-tested). */

// Network failures as reported by Node/Chromium and by uv
const NETWORK_RE =
  /ENOTFOUND|ECONNRESET|ETIMEDOUT|ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ERR_CONNECTION|ERR_TIMED_OUT|network|error sending request|client error \(Connect\)|operation timed out|dns error|failed to fetch/i
// A file locked by another program (antivirus scanning a fresh download, Explorer, …)
const LOCKED_RE = /Access is denied|os error 5\b|os error 32\b|being used by another process|EBUSY|EPERM/i

export function retryReason(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err)
  if (NETWORK_RE.test(msg)) return 'The download server is slow to answer.'
  if (LOCKED_RE.test(msg)) return 'A file was busy (often antivirus checking a new download).'
  return 'Something went wrong.'
}

export function friendly(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err)
  if (LOCKED_RE.test(msg) && !NETWORK_RE.test(msg))
    return 'Another program (often antivirus) kept a file locked. Wait a minute and try again — finished downloads are kept.'
  if (NETWORK_RE.test(msg))
    return 'Could not reach the download server. Check your internet connection and try again — finished downloads are kept.'
  if (/ENOSPC/i.test(msg)) return 'Your disk is full. Free some space and try again.'
  return msg
}
